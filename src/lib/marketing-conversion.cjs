const conversionStores = [
  { id: 'all', name: '全店舗' },
  { id: 'sekimae', name: '関前店' },
  { id: 'musashisakai', name: '武蔵境店' },
  { id: 'unknown', name: '店舗未特定' },
]

const normalizeName = value => String(value || '').normalize('NFKC').replace(/\s/g, '')
const normalizeEmail = value => String(value || '').trim().toLowerCase()
const validDay = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value + 'T00:00:00Z')) && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value

function mergeEmailApplicants(input) {
  const groups = []
  const excludedIds = new Set(input.filter(row => row.exclusion?.kind === 'sales').flatMap(row => row.message_ids || []))
  for (const raw of [...input].sort((a, b) => a.applied_on.localeCompare(b.applied_on))) {
    if (!validDay(raw.applied_on) || !Array.isArray(raw.message_ids) || !raw.message_ids.length) throw new Error('Verified application email is required')
    const excludedCount = raw.message_ids.filter(id => excludedIds.has(id)).length
    if (excludedCount === raw.message_ids.length) continue
    if (excludedCount) throw new Error('Mixed sales and trial emails require separate application records')
    const names = [...new Set((raw.names || []).map(normalizeName).filter(Boolean))]
    const emails = [...new Set((raw.emails || []).map(normalizeEmail).filter(Boolean))]
    if (!names.length || names.some(name => /テスト|test|動作確認|計測|予約不要/i.test(name) || ['三井達雄', 'TatsuoMitsui', '榎本純', '純榎本'].includes(name))) throw new Error('Excluded application')
    const candidates = groups.filter(row => row.message_ids.some(id => raw.message_ids.includes(id)) || row.names.some(name => names.includes(name)) || row.emails.some(email => emails.includes(email)))
    if (candidates.length > 1) throw new Error('Conflicting application identities require review')
    const prior = candidates[0]
    if (prior) {
      prior.names = [...new Set([...prior.names, ...names])]
      prior.emails = [...new Set([...prior.emails, ...emails])]
      prior.message_ids = [...new Set([...prior.message_ids, ...raw.message_ids])]
      prior.confirmed_member_ids = [...new Set([...prior.confirmed_member_ids, ...(raw.confirmed_member_ids || [])])]
    } else groups.push({ ...raw, names, emails, store: raw.store || 'unknown', confirmed_member_ids: raw.confirmed_member_ids || [] })
  }
  return groups
}

function reconcileEmailApplicants(applicants, members, through, checkedAt = new Date().toISOString()) {
  if (!validDay(through)) throw new Error('Invalid reporting day')
  const grouped = new Map()
  const rows = mergeEmailApplicants(applicants).filter(row => row.applied_on <= through)
  for (const row of rows) {
    const matches = members.filter(member => row.confirmed_member_ids.length ? row.confirmed_member_ids.includes(member.id) :
      row.names.includes(normalizeName(member.full_name)) || [member.email, member.google_calendar_email].some(value => value && row.emails.includes(normalizeEmail(value))))
    const dates = matches.flatMap(member => (member.membership_history || []).filter(history => {
      const plan = String(history.plan || '').normalize('NFKC')
      return validDay(history.start_date) && /(月[0-9]+|ダイエット|コース|オンライン)/.test(plan) && !/^(体験|未契約|休会|退会)/.test(plan)
    }).map(history => history.start_date))
    const status = dates.some(day => day <= through) ? 'enrolled' : dates.length ? 'scheduled' : 'not_found'
    const value = { date: row.applied_on, store: row.store, source: row.source || 'unknown', status, count: 1 }
    const key = JSON.stringify([value.date, value.store, value.source, value.status])
    const prior = grouped.get(key)
    if (prior) prior.count++
    else grouped.set(key, value)
  }
  return { schemaVersion: 1, policy: 'email-application-started-plan-v1', checkedAt,
    from: rows[0]?.applied_on || null, through, enrollmentThrough: through, rows: [...grouped.values()] }
}

function summarizeConversions(data, year = 'all', store = 'all') {
  const all = data.rows.filter(row => row.date <= data.through)
  const scoped = all.filter(row => (store === 'all' || row.store === store) && (year === 'all' || row.date.startsWith(year + '-')))
  const count = rows => rows.reduce((total, row) => total + row.count, 0)
  const summary = rows => {
    const applicants = count(rows)
    const enrolled = count(rows.filter(row => row.status === 'enrolled'))
    return { applicants, enrolled, scheduled: count(rows.filter(row => row.status === 'scheduled')), rate: applicants ? Math.round(enrolled / applicants * 1000) / 10 : null }
  }
  const years = [...new Set(all.map(row => row.date.slice(0, 4)))].sort()
  const periods = year === 'all' ? years : Array.from({ length: 12 }, (_, index) => `${year}-${String(index + 1).padStart(2, '0')}`)
  return { ...summary(scoped), years, periods: periods.map(period => ({ period, ...summary(scoped.filter(row => row.date.startsWith(period))) })),
    stores: ['sekimae', 'musashisakai', 'unknown'].map(id => ({ id, ...summary(all.filter(row => row.store === id && (year === 'all' || row.date.startsWith(year + '-')))) })) }
}

module.exports = { conversionStores, summarizeConversions, mergeEmailApplicants, reconcileEmailApplicants }
