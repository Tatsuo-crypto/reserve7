const { readFileSync, writeFileSync } = require('node:fs')
const { resolve, dirname } = require('node:path')
const { summarizeConversions, conversionStores } = require('../src/lib/marketing-conversion.cjs')

function mountConversionReport() {
  if (!data.emailConversion) return
  const old = document.getElementById('monthsPanel')
  const section = document.createElement('section')
  section.id = 'emailConversions'
  section.className = 'report-item'
  section.setAttribute('aria-label', '体験申込・入会')
  const heading = document.createElement('h2')
  heading.className = 'report-title'
  heading.textContent = '体験申込・入会'
  const body = document.createElement('div')
  body.className = 'report-body'
  body.innerHTML = '<div class="conversion-filters"><select aria-label="入会集計の期間" id="conversionYear"></select><select aria-label="入会集計の店舗" id="conversionStore"></select></div><div id="conversionSummary"></div>'
  section.append(heading, body)
  old.before(section)
  const yearSelect = document.getElementById('conversionYear')
  const storeSelect = document.getElementById('conversionStore')
  const years = summarizeConversions(data.emailConversion).years
  yearSelect.innerHTML = '<option value="all">全期間</option>' + years.map(year => '<option value="' + year + '">' + year + '年</option>').join('')
  storeSelect.innerHTML = conversionStores.map(shop => '<option value="' + shop.id + '">' + shop.name + '</option>').join('')
  const rate = value => value == null ? '―' : value.toFixed(1) + '%'
  const renderConversion = () => {
    if (!data.emailConversion) return
    old.hidden = true
    const result = summarizeConversions(data.emailConversion, yearSelect.value, storeSelect.value)
    const tableHead = label => '<thead><tr><th>' + label + '</th><th>申込</th><th>入会</th><th>入会率</th></tr></thead>'
    const tableRow = (label, row, attr) => '<tr ' + attr + '><th>' + label + '</th><td>' + row.applicants + '人</td><td>' + row.enrolled + '人</td><td>' + rate(row.rate) + '</td></tr>'
    document.getElementById('conversionSummary').innerHTML = '<dl class="conversion-totals"><div><dt>体験申込</dt><dd data-conversion-total="applicants">' + result.applicants + '<small>人</small></dd></div><div><dt>入会</dt><dd data-conversion-total="enrolled">' + result.enrolled + '<small>人</small></dd></div><div><dt>入会率</dt><dd data-conversion-total="rate">' + rate(result.rate) + '</dd></div></dl>' +
      '<table class="conversion-table" aria-label="店舗別集計">' + tableHead('店舗') + '<tbody>' + result.stores.filter(shop => shop.id !== 'unknown' || shop.applicants).map(shop => tableRow(conversionStores.find(item => item.id === shop.id).name, shop, 'data-conversion-store="' + shop.id + '"')).join('') + '</tbody></table>' +
      '<table class="conversion-table" aria-label="期間別集計">' + tableHead(yearSelect.value === 'all' ? '年' : '月') + '<tbody>' + result.periods.map(row => tableRow(yearSelect.value === 'all' ? row.period + '年' : Number(row.period.slice(5)) + '月', row, 'data-conversion-period="' + row.period + '"')).join('') + '</tbody></table>' +
      '<details class="conversion-method"><summary>集計基準・確認日</summary><p>' + data.emailConversion.from + '〜' + data.emailConversion.through + '</p><p>申込メールの人数。重複・テストは除外。入会は開始済みの通常プラン履歴。過去の移行分・退会済みを含み、申込月・申込店舗に集計します。開始前のプランは入会予定です。</p></details>'
  }
  yearSelect.addEventListener('change', renderConversion)
  storeSelect.addEventListener('change', renderConversion)
  const previousRender = render
  render = function () { previousRender(); renderConversion() }
  renderConversion()
}

function update(snapshotPath, conversionPath) {
  const snapshot = JSON.parse(readFileSync(snapshotPath, 'utf8'))
  const data = JSON.parse(readFileSync(conversionPath, 'utf8'))
  const required = ['schemaVersion', 'policy', 'checkedAt', 'from', 'through', 'enrollmentThrough', 'rows']
  if (Object.keys(data).some(key => !required.includes(key)) || required.some(key => !(key in data)) || data.policy !== 'email-application-started-plan-v1') throw new Error('Invalid anonymous conversion data')
  if (data.rows.some(row => Object.keys(row).some(key => !['date', 'store', 'source', 'status', 'count'].includes(key)))) throw new Error('Private fields cannot be published')
  snapshot.emailConversion = data
  const htmlPath = resolve(dirname(snapshotPath), 'index.html')
  let html = readFileSync(htmlPath, 'utf8')
  const addon = `<style id="email-conversion-style">
    #emailConversions{font-size:13px;letter-spacing:0}#emailConversions .report-title{font-size:14px;font-weight:600}#emailConversions .report-body{padding:14px}
    .conversion-filters{display:flex;gap:8px;margin-bottom:14px}.conversion-filters select{min-height:44px;max-width:50%;border:1px solid #d8dedb;border-radius:8px;padding:0 10px;background:white;color:#303b35;font:inherit}
    .conversion-totals{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));margin:0 0 18px;padding:14px 0;border-block:1px solid #e1e5e3;text-align:center}.conversion-totals>div+div{border-left:1px solid #e1e5e3}.conversion-totals dt{font-size:12px;color:#68746d}.conversion-totals dd{font-size:22px;font-weight:500;margin:4px 0 0}.conversion-totals small{font-size:12px;margin-left:3px;font-weight:400}
    .conversion-table{width:100%;table-layout:fixed;border-collapse:collapse;margin:0 0 20px}.conversion-table th,.conversion-table td{padding:11px 0;border-bottom:1px solid #e1e5e3;text-align:right;font-size:13px;font-weight:400;white-space:nowrap}.conversion-table th:first-child{width:31%;text-align:left}.conversion-table thead{color:#68746d}.conversion-method{font-size:12px;color:#68746d}.conversion-method p{margin:8px 0}
  </style><script id="email-conversion-view">const summarizeConversions=${summarizeConversions.toString()};const conversionStores=${JSON.stringify(conversionStores)};(${mountConversionReport.toString()})();</script>`
  html = html.replace(/<style id="email-conversion-style">[\s\S]*?<\/script>/, '')
  html = html.replace('</body>', addon + '\n</body>')
  writeFileSync(snapshotPath, JSON.stringify(snapshot, null, 2) + '\n', { mode: 0o600 })
  writeFileSync(htmlPath, html)
  console.log(JSON.stringify({ updated: true, ...summarizeConversions(data), periods: undefined, stores: undefined }))
}
if (require.main === module) update(resolve(process.argv[2]), resolve(process.argv[3]))
module.exports = { update }
