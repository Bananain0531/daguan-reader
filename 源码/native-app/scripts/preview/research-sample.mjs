// Copyright-free synthetic document and hand-written translations for layout review.
const chartAxes = {left:58, top:344, right:555, bottom:165};

// Both preview PDFs use this 612 × 792 pt plot. Existing synthetic guides
// created by the old half-column crop can be recognized from the original axes.
export function previewCropContainsAxes({x, y, width, height}) {
  const tolerance = .004;
  return x <= chartAxes.left/612+tolerance && x+width >= chartAxes.right/612-tolerance &&
    y <= 1-chartAxes.top/792+tolerance && y+height >= 1-chartAxes.bottom/792-tolerance;
}

export function researchPreviewSample(numberedFigures = false){
  const chartSeries=[
    {title:'Baseline measurements',headingZh:'基线测量',caption:'Baseline scores by group',zh:'各组基线得分',heights:[70,137,104],reference:'At baseline, B leads the groups in Figure 1.',translation:'图 1 显示，乙组的基线得分最高。'},
    {title:'Follow-up measurements',headingZh:'随访测量',caption:'Follow-up scores by group',zh:'各组复测得分',heights:[120,103,158],reference:'In Figure 2, C has the highest score.',translation:'在图 2 中，丙组的得分最高。'},
    {title:'Final measurements',headingZh:'最终测量',caption:'Final scores by group',zh:'各组最终得分',heights:[153,112,87],reference:'The largest final value is A in Figure 3.',translation:'在图 3 中，甲组的最终得分最高。'},
  ];
  const translations={};
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [4 0 R 6 0 R 8 0 R] /Count 3 >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  const topics=[
    ['Independent document reading','双文档独立阅读'],
    ['Comparing methods and findings','对照研究方法与结果'],
    ['Notes, figures and discussion','笔记、图表与讨论'],
  ];
  const rows=[
    ['A flexible space for close reading.','为精读留出灵活的空间。'],
    ['Scroll through the complete document.','通过滚轮连续阅读整篇文献。'],
    ['Both panes follow matching paragraphs.','两侧依据对应段落关联位置。'],
    ['Hover to find the matching sentence.','悬停时查看对应的原文句子。'],
    ['Compare the evidence at your own pace.','按照自己的节奏核对证据。'],
    ['The middle divider changes the width.','拖动中间分隔线调整宽度。'],
    ['Give more room to a detailed figure.','为细节丰富的图表留出空间。'],
    ['The source PDF has zoom controls.','原版 PDF 提供独立的缩放工具。'],
    ['Fit the page to the available width.','让页面适应当前窗口的宽度。'],
    ['Or enlarge a small passage of text.','也可以单独放大一段小字。'],
    ['Continue reading across page breaks.','滚动越过页边界，继续阅读正文。'],
    ['Focus on a paragraph when needed.','需要时点击聚焦当前段落。'],
    ['Charts retain their original geometry.','图表保留原始的位置与结构。'],
    ['Chinese text forms a continuous stream.','中文译文以连续正文呈现。'],
    ['Reflow pairs source and translation.','重排将每段原文与译文上下排列。'],
    ['Links follow paragraphs, not page size.','关联依据段落，而非整页高度。'],
    ['Annotations remain on the source PDF.','原文笔记仍关联原始 PDF。'],
    ['Existing translated passages are reused.','已完成的译文可以继续复用。'],
    ['The sample runs entirely on this device.','本示例完全在当前设备运行。'],
    ['It makes no calls to an AI provider.','不会向 AI 服务商发出请求。'],
    ['This is a sample for interface review.','这是用于审阅界面的示例文档。'],
    ['Your personal library is not opened.','预览不会打开你的个人资料库。'],
    ['Try resizing the two reading panes.','现在可以试试调整两侧窗口。'],
    ['Choose the arrangement that suits you.','选择适合自己的阅读布局。'],
  ];
  const studyRows=[
    ['Three synthetic groups were measured.','此示例比较三个模拟组。'],
    ['Each bar shows one group score.','每根柱代表一个组的得分。'],
    ['All values are on the same scale.','所有得分使用同一量表。'],
    ['Blue represents group A.','蓝色代表甲组。'],
    ['Green represents group B.','绿色代表乙组。'],
    ['Brown represents group C.','棕色代表丙组。'],
    ['Keep the measurement visit in view.','比较时请留意测量时点。'],
    ['A taller bar means a higher score.','柱越高，得分越高。'],
    ['Group labels sit below the axis.','横轴下方标有组别。'],
    ['Compare the rank of all three groups.','可以比较三组得分的排序。'],
    ['Three visits are shown separately.','三个测量时点分别展示。'],
    ['The group order is fixed across visits.','三幅图中组别的顺序一致。'],
    ['The same scoring rule was used.','各次测量使用相同的计分规则。'],
    ['Each panel contains group scores only.','各图仅显示组得分。'],
    ['Individual values are unavailable.','此示例未提供个体数据。'],
    ['No error bars are provided.','图中没有误差线。'],
    ['The sample size is unspecified.','示例未设定样本量。'],
    ['The data illustrate how to read a plot.','这些数据仅用于演示读图方法。'],
  ];
  function text(line,zh,x,y,size=11){translations[line]=zh;return `BT /F1 ${size} Tf ${x} ${y} Td (${line}) Tj ET`;}
  for(let p=1;p<=3;p++){
    const commands=['q 1 1 1 rg 0 0 612 792 re f Q','q 0.15 0.25 0.21 rg'];
    commands.push(text('TRANSIGHT / READING LAB','TRANSIGHT / 阅读实验室',42,754,10));
    commands.push(numberedFigures?text(chartSeries[p-1].title,chartSeries[p-1].headingZh,42,715,23):text(topics[p-1][0],topics[p-1][1],42,715,23));
    commands.push(text(`A local preview document - Page ${p}`,`本地预览示例 · 第 ${p} 页`,42,686,10));
    commands.push('0.65 0.72 0.64 RG 1 w 42 670 m 570 670 l S');
    const chart=chartSeries[p-1];
    const body=numberedFigures?studyRows:rows;
    const columnLines=body.length/2;
    for(let i=0;i<body.length;i++){
      const [line,zh]=numberedFigures?(i===2?[chart.reference,chart.translation]:body[i]):rows[(i+(p-1)*4)%rows.length];
      commands.push(text(line,zh,i<columnLines?42:320,640-(i%columnLines)*19));
    }
    commands.push(numberedFigures?text(`Figure ${p}. ${chart.caption}.`,`图 ${p} · ${chart.zh}`,42,374,12):text('Figure: a sample comparison','图表：示例对照',42,374,12));
    const {left, top, right, bottom} = chartAxes;
    commands.push(`0.4 0.5 0.42 RG 1 w ${left} ${bottom} m ${left} ${top} l ${left} ${bottom} m ${right} ${bottom} l S`);
    const [a,b,c]=numberedFigures?chart.heights:chartSeries[0].heights;
    commands.push(`0.3 0.5 0.65 rg 105 165 65 ${a} re f 0.58 0.66 0.45 rg 230 165 65 ${b} re f 0.7 0.47 0.35 rg 355 165 65 ${c} re f`);
    commands.push('0.15 0.25 0.21 rg',text('Group A','甲组',110,144,10),text('Group B','乙组',235,144,10),text('Group C','丙组',360,144,10));
    commands.push(text('Synthetic data for visual review only.','仅用于界面审阅的合成数据。',42,104,10));
    commands.push(text(`Reading Lab / ${p}`,`阅读实验室 / ${p}`,42,42,9),'Q');
    const stream=commands.join('\n');
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${objects.length+2} 0 R >>`);
    objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  }
  // This fixture uses ASCII text and drawing commands, so character and byte offsets match.
  let pdf='%PDF-1.4\n',offsets=[0];
  objects.forEach((object,i)=>{offsets.push(pdf.length);pdf+=`${i+1} 0 obj\n${object}\nendobj\n`;});
  const start=pdf.length;pdf+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
  return {pdf:btoa(pdf),translations};
}
