const { readFileSync, writeFileSync, existsSync } = require('node:fs')
const { resolve } = require('node:path')
const { mergeEmailApplicants } = require('../src/lib/marketing-conversion.cjs')

const [auditDirectory, outputPath, ...links] = process.argv.slice(2)
if (!auditDirectory || !outputPath) throw new Error('Usage: prepare-marketing-baseline.cjs AUDIT_DIR PRIVATE_OUTPUT [receipt=member-id]')
if (existsSync(outputPath)) throw new Error('Existing source ledger will not be overwritten')
const input = JSON.parse(readFileSync(resolve(auditDirectory, 'admission-rate-audit-input-20261225.json'), 'utf8'))
const result = JSON.parse(readFileSync(resolve(auditDirectory, 'admission-rate-audit-result-20261225.json'), 'utf8'))
const confirmed = new Map(links.map(link => link.split('=')))
const rows = result.people.map(person => {
  const source = input.leads.filter(lead => person.receipts.includes(lead.id))
  return {
    applicant_key: 'gmail:' + person.receipts[0], applied_on: person.date, store: person.store || 'unknown', source: 'unknown',
    names: [...new Set([person.name, ...source.map(lead => lead.name)])],
    emails: [...new Set(source.map(lead => lead.email).filter(Boolean))], message_ids: person.receipts,
    confirmed_member_ids: [person.receipts.map(id => confirmed.get(id)).find(Boolean) || person.memberId].filter(Boolean),
  }
})
const applicants = mergeEmailApplicants(rows)
if (applicants.length !== 104) throw new Error('Baseline applicant count does not match the approved audit')
writeFileSync(outputPath, JSON.stringify({ checkedThrough: result.checkedAt, applicants }, null, 2), { mode: 0o600, flag: 'wx' })
console.log(JSON.stringify({ prepared: true, applicants: applicants.length }))
