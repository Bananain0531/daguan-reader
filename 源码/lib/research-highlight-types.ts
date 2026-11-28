/** Persistent highlight coordinates are normalized against the original PDF page. */
export type ResearchHighlightColor = 'yellow' | 'green' | 'blue' | 'pink';
export type ResearchHighlightRect = {x:number;y:number;width:number;height:number};
export type ResearchHighlightSegment = {page:number;text:string;rects:ResearchHighlightRect[]};
export type ResearchHighlight = {
  id:string;
  color:ResearchHighlightColor;
  quote:string;
  note?:string;
  createdAt:number;
  segments:ResearchHighlightSegment[];
};
