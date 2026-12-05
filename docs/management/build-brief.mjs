import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deflateRawSync } from "node:zlib";
import { meta, pages } from "./brief-content.mjs";

const dir = path.dirname(fileURLToPath(import.meta.url));
const base = "DPDP-Readiness-Management-Brief";
const xml = s => String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const legal = {
  L1: "https://www.indiacode.nic.in/bitstream/123456789/22037/1/a2023-22.pdf#page=5",
  L2: "https://www.meity.gov.in/static/uploads/2025/11/53450e6e5dc0bfa85ebd78686cadad39.pdf",
};
const htmlText = s => xml(s).replace(/\[(L[12])\]/g, (_m, key) => `<a class="citation" href="${xml(legal[key])}">[${key}]</a>`);
const logo = fs.readFileSync(path.resolve(dir, "../../public/brand/breach-guide-logo.png")).toString("base64");
function htmlBlock(b) {
  switch (b.type) {
    case "p": return `<p>${htmlText(b.text)}</p>`;
    case "h": return `<h3>${htmlText(b.text)}</h3>`;
    case "callout": return `<aside><strong>${htmlText(b.title)}</strong><p>${htmlText(b.text)}</p></aside>`;
    case "bullets": return `<ul>${b.items.map(s => `<li>${htmlText(s)}</li>`).join("")}</ul>`;
    case "stats": return `<div class="stats">${b.items.map(([n,s]) => `<div><b>${xml(n)}</b><span>${xml(s)}</span></div>`).join("")}</div>`;
    case "flow": return `<div class="flow">${b.items.map((s,i) => `<div><span>${i+1}</span>${xml(s)}</div>`).join("")}</div>`;
    case "table": return `<table class="cols-${b.headers.length}"><thead><tr>${b.headers.map(s => `<th>${htmlText(s)}</th>`).join("")}</tr></thead><tbody>${b.rows.map(row => `<tr>${row.map(s => `<td>${htmlText(s)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
    case "links": return `<ul class="links">${b.items.map(([title,url]) => `<li><a href="${xml(url)}">${xml(title)}</a></li>`).join("")}</ul>`;
    default: throw Error("Unknown content block " + b.type);
  }
}
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${xml(meta.title)} — ${xml(meta.subtitle)}</title><style>
@page { size: A4; margin: 0; }
* { box-sizing: border-box; } html { background: #e8edeb; } body { margin: 0; color: #243e36; font: 10.5pt/1.4 "Segoe UI", Arial, sans-serif; }
.page { background: #fff; width: 210mm; height: 297mm; margin: 8mm auto; padding: 14mm 17mm 12mm; display: flex; flex-direction: column; position: relative; box-shadow: 0 2px 14px #173d3520; overflow: hidden; }
.page::before { content: ""; height: 2.8mm; background: #174d3e; position: absolute; inset: 0 0 auto; }
.running { font-size: 8pt; letter-spacing: .09em; text-transform: uppercase; color: #53736a; display: flex; justify-content: space-between; border-bottom: 1px solid #dce5df; padding-bottom: 3mm; margin-bottom: 6mm; }
.body { flex: 1; min-height: 0; }
.kicker { color: #51765f; font-size: 8pt; font-weight: 700; letter-spacing: .11em; text-transform: uppercase; margin: 0 0 2.8mm; }
h1 { font-size: 25pt; line-height: 1.12; color: #143f33; font-weight: 650; letter-spacing: -.7px; margin: 0 0 5mm; max-width: 165mm; }
h3 { font-size: 12pt; line-height: 1.25; color: #174d3e; margin: 4.2mm 0 2mm; }
p { margin: 0 0 3mm; } ul { padding-left: 5mm; margin: 2mm 0 4mm; } li { padding-left: 1mm; margin: 0 0 1.8mm; }
table { width: 100%; border-collapse: collapse; table-layout: fixed; margin: 3.3mm 0 4mm; font-size: 9pt; line-height: 1.33; }
th { text-align: left; background: #174d3e; color: #fff; font-weight: 600; padding: 2.4mm 2.6mm; }
td { vertical-align: top; border-bottom: 1px solid #dce5df; padding: 2.5mm 2.6mm; overflow-wrap: break-word; }
tbody tr:nth-child(even) { background: #f2f6f3; } td:first-child { font-weight: 600; color: #174d3e; }
.cols-2 th:first-child { width: 30%; } .cols-3 th:first-child { width: 24%; } .cols-3 th:nth-child(2) { width: 42%; }
aside { border-left: 3px solid #8da98c; background: #edf4ee; padding: 3mm 4mm; margin: 4mm 0; font-size: 10pt; }
aside strong { display: block; color: #174d3e; margin-bottom: 1.4mm; font-size: 10.5pt; } aside p { margin: 0; }
a { color: #176952; text-decoration-thickness: .5px; text-underline-offset: 2px; } .citation { font-size: 8pt; white-space: nowrap; }
.links { font-size: 9pt; margin-bottom: 3mm; } .links li { margin: 1.6mm 0; }
.footer { display: flex; justify-content: space-between; border-top: 1px solid #dce5df; padding-top: 3mm; margin-top: 4mm; color: #647c71; font-size: 8pt; flex-shrink: 0; }
.brand { display: flex; align-items: center; gap: 3mm; color: #174d3e; font-size: 10pt; font-weight: 650; margin: 0 0 6mm; }
.brand img { width: 12mm; height: 12mm; object-fit: contain; } .cover .running { margin-bottom: 6mm; }
.cover h1 { font-size: 34pt; line-height: 1.05; margin-bottom: 4mm; }
.cover .subtitle { font-size: 13pt; margin: 0 0 4mm; color: #567565; }
.cover .version { font-size: 8pt; color: #647c71; margin-bottom: 6mm; }
.stats { display: flex; gap: 3mm; margin: 5mm 0; }
.stats div { flex: 1; background: #eff4ed; border-top: 2px solid #8aa584; border-radius: 0 0 2mm 2mm; padding: 3mm; }
.stats b { display: block; color: #174d3e; font: 700 27pt/1.15 "Segoe UI",Arial,sans-serif; } .stats span { font-size: 9pt; }
.flow { display: flex; gap: 2mm; margin-bottom: 4mm; }
.flow div { flex: 1; background: #edf4ee; border: 1px solid #dce5df; font-size: 9pt; font-weight: 600; padding: 2.5mm; }
.flow span { display: block; color: #718d71; font-size: 8pt; margin-bottom: 1mm; }
@media print { html { background: #fff; } .page { margin: 0; box-shadow: none; break-after: page; } .page:last-child { break-after: auto; } }
</style></head><body>${pages.map((pg,i) => `<section class="page ${pg.cover ? "cover" : ""}" aria-label="Page ${i+1}: ${xml(pg.title)}"><div class="running"><span>${xml(meta.application)}</span><span>${xml(meta.subtitle)}</span></div><main class="body"><p class="kicker">${xml(pg.kicker)}</p>${pg.cover ? `<div class="brand"><img src="data:image/png;base64,${logo}" alt="Breach Guide logo"><span>DPDP readiness<br>Privacy operations & incident preparedness</span></div><h1>${xml(meta.title)}</h1><p class="subtitle">${xml(pg.title)}</p><p class="version">${xml(meta.date)} · ${xml(meta.version)}</p>` : `<h1>${xml(pg.title)}</h1>`}${pg.blocks.map(htmlBlock).join("")}</main><footer class="footer"><span>Management evaluation · ${xml(meta.date)}</span><span>${String(i+1).padStart(2,"0")} / ${pages.length}</span></footer></section>`).join("")}</body></html>`;
fs.writeFileSync(path.join(dir, base + ".html"), html);

function mdBlock(b) {
  switch(b.type) {
    case "p": return b.text;
    case "h": return "### " + b.text;
    case "callout": return `> **${b.title}.** ${b.text}`;
    case "bullets": return b.items.map(s => "- " + s).join("\n");
    case "stats": return b.items.map(([n,s]) => `**${n}** ${s}`).join(" · ");
    case "flow": return b.items.map((s,i) => `${i+1}. ${s}`).join(" → ");
    case "table": return [b.headers, b.headers.map(()=>"---"), ...b.rows].map(r => "| " + r.join(" | ") + " |").join("\n");
    case "links": return b.items.map(([title,url]) => `- [${title}](${url})`).join("\n");
  }
}
fs.writeFileSync(path.join(dir,base+".md"), `# ${meta.title}\n\n${meta.subtitle} · ${meta.date}\n\n${meta.application} · ${meta.version}\n\n` + pages.map((pg,i) => `## ${i+1}. ${pg.title}\n\n` + pg.blocks.map(mdBlock).join("\n\n")).join("\n\n---\n\n") + `\n\n[L1]: ${legal.L1}\n[L2]: ${legal.L2}\n`);

// Editable Word document, using standard OOXML paragraphs and tables (no HTML import).
const relationships = [];
const run = (text, properties="") => `<w:r>${properties ? `<w:rPr>${properties}</w:rPr>` : ""}<w:t xml:space="preserve">${xml(text)}</w:t></w:r>`;
function hyperlink(text,url) {
  let rel = relationships.find(r=>r.url===url);
  if(!rel) { rel={id:"link"+(relationships.length+1),url};relationships.push(rel); }
  return `<w:hyperlink r:id="${rel.id}">${run(text,'<w:color w:val="176952"/><w:u w:val="single"/>')}</w:hyperlink>`;
}
const textRuns = text => String(text).split(/(\[L[12]\])/).map(s => /^\[L[12]\]$/.test(s) ? hyperlink(s,legal[s.slice(1,-1)]) : run(s)).join("");
const para = (text,style="Normal",props="",raw=false) => `<w:p><w:pPr><w:pStyle w:val="${style}"/>${props}</w:pPr>${raw ? text : textRuns(text)}</w:p>`;
function wordTable(headers,rows) {
  const count=headers.length, widths=count===2?[3000,6900]:count===3?[2376,4158,3366]:headers.map(()=>Math.floor(9900/count));
  const cell = (text,col,header) => `<w:tc><w:tcPr><w:tcW w:w="${widths[col]}" w:type="dxa"/>${header ? '<w:shd w:fill="174D3E"/>' : ''}<w:vAlign w:val="top"/></w:tcPr>${para(header ? run(text,'<w:b/><w:color w:val="FFFFFF"/>') : text,"TableText","",header)}</w:tc>`;
  return `<w:tbl><w:tblPr><w:tblW w:w="9900" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblBorders><w:bottom w:val="single" w:sz="4" w:color="DCE5DF"/><w:insideH w:val="single" w:sz="4" w:color="DCE5DF"/></w:tblBorders><w:tblCellMar><w:top w:w="85" w:type="dxa"/><w:left w:w="110" w:type="dxa"/><w:bottom w:w="85" w:type="dxa"/><w:right w:w="110" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${widths.map(w=>`<w:gridCol w:w="${w}"/>`).join("")}</w:tblGrid><w:tr><w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>${headers.map((s,i)=>cell(s,i,true)).join("")}</w:tr>${rows.map((row,i)=>`<w:tr><w:trPr><w:cantSplit/></w:trPr>${row.map((s,col)=>cell(s,col,false).replace('<w:vAlign',i%2===1?'<w:shd w:fill="F2F6F3"/><w:vAlign':'<w:vAlign')).join("")}</w:tr>`).join("")}</w:tbl>`;
}
function wordBlock(b) {
  switch(b.type) {
    case "p":return para(b.text);
    case "h":return para(b.text,"Heading2");
    case "bullets":return b.items.map(s=>para("•  "+s,"Bullet")).join("");
    case "table":return wordTable(b.headers,b.rows)+para("","Spacer");
    case "callout":return para(b.title,"CalloutTitle")+para(b.text,"Callout");
    case "stats":return wordTable(b.items.map(([n])=>n),[b.items.map(([,s])=>s)])+para("","Spacer");
    case "flow":return para(b.items.map((s,i)=>`${i+1}. ${s}`).join("   →   "),"Flow");
    case "links":return b.items.map(([title,url])=>para(hyperlink(title,url),"Reference","",true)).join("");
  }
}
const body = pages.map((pg,i)=>para(pg.kicker,"Kicker",i?"<w:pageBreakBefore/>":"") + (pg.cover ? para(meta.application,"Subtitle")+para(meta.title,"Title")+para(pg.title,"Subtitle")+para(meta.date+" · "+meta.version,"Reference") : para(pg.title,"Heading1")) + pg.blocks.map(wordBlock).join("")).join("");
const ns = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${ns}><w:body>${body}<w:sectPr><w:headerReference w:type="default" r:id="header"/><w:footerReference w:type="default" r:id="footer"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="850" w:right="1003" w:bottom="850" w:left="1003" w:header="350" w:footer="350"/></w:sectPr></w:body></w:document>`;
const style = (id,name,size,color="243E36",bold=false,more="",spacing="80") => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="${spacing}" w:line="265" w:lineRule="auto"/>${more}</w:pPr><w:rPr>${bold?"<w:b/>":""}<w:color w:val="${color}"/><w:sz w:val="${size}"/></w:rPr></w:style>`;
const styles=`<?xml version="1.0" encoding="UTF-8"?><w:styles ${ns}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="21"/><w:lang w:val="en-IN"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="100" w:line="275" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>${style("Title","Title",64,"174D3E",true,'<w:keepNext/>',180)}${style("Heading1","Heading 1",43,"174D3E",true,'<w:keepNext/><w:outlineLvl w:val="0"/>',180)}${style("Heading2","Heading 2",25,"174D3E",true,'<w:keepNext/><w:outlineLvl w:val="1"/>',80)}${style("Kicker","Kicker",17,"53736A",true,'<w:keepNext/>',120)}${style("Subtitle","Subtitle",25,"53736A",false,'<w:keepNext/>',160)}${style("TableText","Table text",18,"243E36",false,"",10)}${style("Reference","Reference",17,"53736A",false,"",75)}${style("Spacer","Spacer",8,"243E36",false,"",35)}${style("Bullet","Bullet",21,"243E36",false,'<w:ind w:left="220" w:hanging="220"/>',90)}${style("CalloutTitle","Callout title",22,"174D3E",true,'<w:keepNext/><w:shd w:fill="EDF4EE"/>',70)}${style("Callout","Callout",20,"243E36",false,'<w:shd w:fill="EDF4EE"/>',140)}${style("Flow","Flow",20,"174D3E",true,'<w:shd w:fill="EDF4EE"/>',150)}</w:styles>`;
const header=`<?xml version="1.0" encoding="UTF-8"?><w:hdr ${ns}>${para(meta.application+"  |  Management briefing","Reference")}</w:hdr>`;
const footer=`<?xml version="1.0" encoding="UTF-8"?><w:ftr ${ns}><w:p><w:pPr><w:jc w:val="right"/></w:pPr>${run("Management evaluation · "+meta.date+"  |  Page ",'<w:sz w:val="16"/><w:color w:val="647C71"/>')}<w:fldSimple w:instr="PAGE">${run("1")}</w:fldSimple></w:p></w:ftr>`;
const rel = (id,type,target,external=false)=>`<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${xml(target)}"${external?' TargetMode="External"':''}/>`;
const docRels=`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rel("styles","styles","styles.xml")}${rel("header","header","header1.xml")}${rel("footer","footer","footer1.xml")}${relationships.map(r=>rel(r.id,"hyperlink",r.url,true)).join("")}</Relationships>`;
const types=`<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${[["document","document.main"],["styles","styles"],["header1","header"],["footer1","footer"]].map(([file,type])=>`<Override PartName="/word/${file}.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${type}+xml"/>`).join("")}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`;
const rootRels=`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rel("document","officeDocument","word/document.xml")}<Relationship Id="core" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`;
const core=`<?xml version="1.0" encoding="UTF-8"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xml(meta.title)}</dc:title><dc:subject>Management evaluation, features and proposed pilot</dc:subject><dc:creator>${xml(meta.application)}</dc:creator><dc:description>Prepared 5 December 2026 for the version-4 branch.</dc:description><dcterms:created xsi:type="dcterms:W3CDTF">2026-12-05T00:00:00Z</dcterms:created></cp:coreProperties>`;
function crc32(buffer) { let crc=0xffffffff; for(const byte of buffer){crc^=byte;for(let n=0;n<8;n++)crc=(crc>>>1)^(crc&1?0xedb88320:0);}return (crc^0xffffffff)>>>0; }
function zip(files) {
  const locals=[],central=[];let offset=0;
  for(const [name,text] of Object.entries(files)) {
    const filename=Buffer.from(name),plain=Buffer.from(text),compressed=deflateRawSync(plain),crc=crc32(plain);
    const local=Buffer.alloc(30);local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);local.writeUInt16LE(8,8);local.writeUInt32LE(crc,14);local.writeUInt32LE(compressed.length,18);local.writeUInt32LE(plain.length,22);local.writeUInt16LE(filename.length,26);
    locals.push(local,filename,compressed);
    const entry=Buffer.alloc(46);entry.writeUInt32LE(0x02014b50,0);entry.writeUInt16LE(20,4);entry.writeUInt16LE(20,6);entry.writeUInt16LE(8,10);entry.writeUInt32LE(crc,16);entry.writeUInt32LE(compressed.length,20);entry.writeUInt32LE(plain.length,24);entry.writeUInt16LE(filename.length,28);entry.writeUInt32LE(offset,42);central.push(entry,filename);offset+=local.length+filename.length+compressed.length;
  }
  const directory=Buffer.concat(central),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(Object.keys(files).length,8);end.writeUInt16LE(Object.keys(files).length,10);end.writeUInt32LE(directory.length,12);end.writeUInt32LE(offset,16);return Buffer.concat([...locals,directory,end]);
}
fs.writeFileSync(path.join(dir,base+".docx"),zip({"[Content_Types].xml":types,"_rels/.rels":rootRels,"word/document.xml":document,"word/styles.xml":styles,"word/_rels/document.xml.rels":docRels,"word/header1.xml":header,"word/footer1.xml":footer,"docProps/core.xml":core}));
console.log(JSON.stringify({written:[base+".html",base+".docx",base+".md"],sections:pages.length,words:JSON.stringify(pages).split(/\s+/).length},null,2));
