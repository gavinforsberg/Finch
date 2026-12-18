// Minimal single-worksheet XLSX. The archive uses ZIP method 0 (stored) so the
// same writer works offline in the browser and Electron without native modules.
const utf8 = new TextEncoder()
const contentType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const xmlDeclaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const packageNs = 'http://schemas.openxmlformats.org/package/2006'
const sheetNs = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const crcTable = Uint32Array.from({length:256},(_,n)=>{
  for (let i=0;i<8;i++) n=(n>>>1)^((n&1)?0xedb88320:0)
  return n
})

function crc32(data) {
  let n=0xffffffff
  for (const byte of data) n=(n>>>8)^crcTable[(n^byte)&255]
  return (n^0xffffffff)>>>0
}

function zip(parts) {
  const bodies=[], directory=[]
  let length=0, centralSize=0
  for (const [filename,xml] of Object.entries(parts)) {
    const name=utf8.encode(filename)
    const data=utf8.encode(xmlDeclaration+xml)
    const local=new DataView(new ArrayBuffer(30))
    local.setUint32(0,0x04034b50,true)
    local.setUint16(4,20,true)
    local.setUint16(12,33,true) // January 1, 1980 in DOS format.
    local.setUint32(14,crc32(data),true)
    local.setUint32(18,data.length,true)
    local.setUint32(22,data.length,true)
    local.setUint16(26,name.length,true)
    const entry=new DataView(new ArrayBuffer(46))
    entry.setUint32(0,0x02014b50,true)
    entry.setUint16(4,20,true)
    new Uint8Array(entry.buffer).set(new Uint8Array(local.buffer,4),6)
    entry.setUint32(42,length,true)
    bodies.push(local,name,data)
    directory.push(entry,name)
    length+=local.byteLength+name.length+data.length
    centralSize+=entry.byteLength+name.length
  }
  if (length+centralSize>0xffffffff) throw Error('Workbook too large. Select a shorter reporting period.')
  const end=new DataView(new ArrayBuffer(22))
  end.setUint32(0,0x06054b50,true)
  end.setUint16(8,directory.length/2,true)
  end.setUint16(10,directory.length/2,true)
  end.setUint32(12,centralSize,true)
  end.setUint32(16,length,true)
  return new Blob([...bodies,...directory,end],{type:contentType})
}

function xmlText(value) {
  return String(value)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/gu,'\ufffd')
    .replace(/_x[0-9a-f]{4}_/gi,match=>'_x005F_'+match.slice(1))
    .replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
    .replaceAll('"','&quot;').replaceAll("'",'&apos;').replaceAll('\r','&#13;')
}

function columnName(index) {
  let letters=''
  for (let i=index+1;i>0;i=Math.floor((i-1)/26)) letters=String.fromCharCode(65+(i-1)%26)+letters
  return letters
}

const styles=`<styleSheet xmlns="${sheetNs}">
  <numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0.00;[Red](&quot;$&quot;#,##0.00)"/></numFmts>
  <fonts count="3">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font>
    <font><b/><color rgb="FF076857"/><sz val="12"/><name val="Calibri"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF087B67"/><bgColor indexed="64"/></patternFill></fill>
  </fills>
  <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="5">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="10" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
  </cellXfs>
  <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`

function cell(value,ref,style) {
  const attributes=`r="${ref}" s="${style}"`
  if (typeof value==='number') {
    if (!Number.isFinite(value)) throw Error(`Invalid number in ${ref}.`)
    return `<c ${attributes} t="n"><v>${value}</v></c>`
  }
  if (typeof value==='boolean') return `<c ${attributes} t="b"><v>${+value}</v></c>`
  const text=String(value ?? '')
  if (text.length>32767) throw Error(`Text in ${ref} exceeds Excel’s cell limit.`)
  // Keep imported payees and labels as text even when they start with "=".
  return `<c ${attributes} t="inlineStr"><is><t xml:space="preserve">${xmlText(text)}</t></is></c>`
}

/** A one-based header row and optional per-column 'money' or 'percent' formats. */
export function xlsx(rows,{name='Report',headerRow=1,formats=[]}={}) {
  if (!Number.isInteger(headerRow) || headerRow<1 || headerRow>rows.length || !rows[headerRow-1]?.length)
    throw Error('A header row is required for Excel export.')
  if (rows.length>1048576 || rows.some(row=>row.length>16384))
    throw Error('Too many rows or columns for Excel. Select a smaller report.')
  const title=String(name).replace(/[:\\/?*[\]]/g,' ').trim().slice(0,31).replace(/^'+|'+$/g,'') || 'Report'
  const widths=[]
  const body=rows.map((row,r)=>{
    const n=r+1
    const cells=row.map((value,c)=>{
      const size=[...String(value ?? '')].length
      widths[c]=Math.max(widths[c] || 15,Math.min(50,size+4))
      const style=n===headerRow ? 1 : n<headerRow ? 4 : typeof value!=='number' ? 0
        : formats[c]==='money' ? 2 : formats[c]==='percent' ? 3 : 0
      return cell(value,columnName(c)+n,style)
    })
    return `<row r="${n}"${n<=headerRow?' ht="21" customHeight="1"':''}>${cells.join('')}</row>`
  }).join('')
  const columns=widths.map((width,i)=>`<col min="${i+1}" max="${i+1}" width="${width}" customWidth="1"/>`).join('')
  const lastColumn=columnName(rows[headerRow-1].length-1)
  const filter=rows.length>headerRow ? `<autoFilter ref="A${headerRow}:${lastColumn}${rows.length}"/>` : ''
  return zip({
    '[Content_Types].xml':`<Types xmlns="${packageNs}/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>
      <Override PartName="/xl/workbook.xml" ContentType="${contentType}.main+xml"/>
      <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
      <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
    </Types>`,
    '_rels/.rels':`<Relationships xmlns="${packageNs}/relationships">
      <Relationship Id="rId1" Type="${office}/officeDocument" Target="xl/workbook.xml"/>
    </Relationships>`,
    'xl/workbook.xml':`<workbook xmlns="${sheetNs}" xmlns:r="${office}">
      <sheets><sheet name="${xmlText(title)}" sheetId="1" r:id="rId1"/></sheets>
    </workbook>`,
    'xl/_rels/workbook.xml.rels':`<Relationships xmlns="${packageNs}/relationships">
      <Relationship Id="rId1" Type="${office}/worksheet" Target="worksheets/sheet1.xml"/>
      <Relationship Id="rId2" Type="${office}/styles" Target="styles.xml"/>
    </Relationships>`,
    'xl/styles.xml':styles,
    'xl/worksheets/sheet1.xml':`<worksheet xmlns="${sheetNs}">
      <sheetViews><sheetView workbookViewId="0"><pane ySplit="${headerRow}" topLeftCell="A${headerRow+1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
      <cols>${columns}</cols><sheetData>${body}</sheetData>${filter}
    </worksheet>`
  })
}
