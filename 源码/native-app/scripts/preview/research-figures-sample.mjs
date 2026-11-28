// A vector plot, an adjacent independent plot, an unruled text table, and
// ordinary prose referring to the figures. The last page has no text layer.
export function researchFiguresSample(embedded = false) {
  const text=(x,y,s)=>`BT /F 11 Tf ${x} ${y} Td (${s}) Tj ET`;
  const objects=['<< /Type /Catalog /Pages 2 0 R >>',`<< /Type /Pages /Kids [4 0 R 6 0 R 8 0 R ${embedded?'10 0 R':''}] /Count ${embedded?4:3} >>`,'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  const graph=(x,color)=>`${color} rg ${x} 480 42 128 re f ${x+55} 480 42 70 re f`;
  const rows=[
    [text(36,720,'Figure 1 shows the difference between groups.'),graph(65,'1 0 0'),graph(368,'0 0 1'),'0 g',
      text(45,459,'Fig. 1. Response in treated'),text(45,446,'cells after twelve hours.'),text(335,459,'Figure 2: Untreated cells.')],
    [text(40,710,'Table 1. Treatment estimates.'),...['Group|Change|Error','A|12.1|0.3','B|9.3|0.8'].flatMap((s,i)=>s.split('|').map((v,j)=>text(45+100*j,675-i*19,v))),text(40,411,'Table 1 presents the estimates for each group.'),text(40,365,'Compare the measurements with Figure 1 on the preceding page.')],
    ['.3 .4 .5 rg 0 0 612 792 re f'],
  ];
  for(const commands of rows) {
    const stream=commands.join('\n');
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F 3 0 R >> >> /Contents ${objects.length+2} 0 R >>`,`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  }
  if(embedded) {
    const stream=text(42,730,'A photograph without a caption.')+'\nq 300 0 0 150 120 350 cm /Photo Do Q';
    const pixels='ff00000000ff00ff00ffaa00'.repeat(4)+'>';
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F 3 0 R >> /XObject << /Photo 12 0 R >> >> /Contents 11 0 R >>',
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
      `<< /Type /XObject /Subtype /Image /Width 4 /Height 4 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /ASCIIHexDecode /Length ${pixels.length} >>\nstream\n${pixels}\nendstream`);
  }
  return encodePdf(objects);
}

export function researchScanSample(withChart = false) {
  const stream='q 612 0 0 792 0 0 cm /Scan Do Q';
  const width=withChart?96:4,height=withChart?96:4;
  const pixels=withChart?Array.from({length:width*height},(_,i)=>{
    const x=i%width,y=Math.floor(i/width);
    if(x>=12&&x<=85&&y===78) return '333333';
    if(x>=25&&x<=40&&y>=34&&y<78) return '508aa2';
    if(x>=54&&x<=69&&y>=18&&y<78) return '77924c';
    return 'ffffff';
  }).join('')+'>':'001122ffffff'.repeat(8)+'>';
  return encodePdf(['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Scan 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /ASCIIHexDecode /Length ${pixels.length} >>\nstream\n${pixels}\nendstream`]);
}

function encodePdf(objects) {
  let pdf='%PDF-1.4\n';const offsets=[];
  objects.forEach((obj,i)=>{offsets.push(pdf.length);pdf+=`${i+1} 0 obj\n${obj}\nendobj\n`;});
  const end=pdf.length;
  pdf+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+offsets.map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+`trailer\n<< /Root 1 0 R /Size ${objects.length+1} >>\nstartxref\n${end}\n%%EOF`;
  return Buffer.from(pdf).toString('base64');
}

