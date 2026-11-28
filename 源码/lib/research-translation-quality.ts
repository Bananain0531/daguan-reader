/** Reject demonstrably untranslated natural-language output without treating
 * scientific identifiers, author lines or references as untranslated prose.
 * Short Title Case names and single words are deliberately conservative: text
 * alone cannot reliably distinguish an author's name from a short heading. */
const englishFunctionWords=new Set('a an the and or but for of with without from to in on at by as than that this these those which who whose when where while is are was were be been being has have had do does did can could may might must shall should will would not no we our it its their they you your into over under between among across during through using versus vs'.split(' '));
const commonShortEnglishWords=new Set('am an as at be by do go he hi if in is it me my no of oh ok on or ox so to up us we'.split(' '));
const scientificUnits=new Set('mm cm nm um pm km mg kg ug ng pg ml dl ul ms ns ps hz khz mhz ghz mol mmol umol pa kpa mpa mv uv db dpi bpm'.split(' '));
const comparable=(value:string)=>value.normalize('NFKC').replace(/\u00ad/g,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,'');
function preservedBibliography(value:string){
  const text=value.normalize('NFKC').replace(/\s+/g,' ').trim();
  // A conventional bibliographic entry starts with surname/initial authors and
  // a parenthesized year. Its title remains part of the citable reference.
  return /^(?:\[\d+\]\s*)?[A-Z][\p{L}’'-]+,\s*(?:[A-Z]\.\s*){1,4}.{0,650}?\([12]\d{3}[a-z]?\)\s*\./u.test(text);
}
function preservedJournalTitle(value:string){
  const title=value.trim().split('|').at(-1)?.trim()||'';
  if(title.length<=100&&/^(?:[A-Z][a-z]{0,12}\.?\s*){2,}$/.test(title)&&(title.match(/[A-Z][a-z]{0,12}\./g)||[]).length>=2)return true;
  if(title.length>160||!/^(?:(?:The|International|European|American|British|Chinese|Asian|World)\s+)*(?:Journal|Proceedings|Transactions|Annals|Bulletin|Frontiers|Nature|Science|Cell)\b/.test(title))return false;
  return (title.match(/[A-Za-z]+/g)||[]).every(word=>/^[A-Z][a-z]+$/.test(word)||englishFunctionWords.has(word.toLowerCase()));
}
function protectedAuthorOrCitationLine(value:string){
  const line=value.trim().replace(/^[“”"’']+|[“”"’']+$/g,'');
  if(preservedJournalTitle(line))return true;
  if(/^[A-Z][A-Za-z’'-]+\s+et\s+al\.?[,;]?$/.test(line))return true;
  // Initial/surname author lists and author-year citations are content to retain.
  const initialName='(?:[A-Z][A-Za-z\\u00c0-\\u024f’\\x27-]+,\\s*(?:[A-Z]\\.?\\s*){1,3}|(?:[A-Z]\\.\\s*){1,3}[A-Z][A-Za-z\\u00c0-\\u024f’\\x27-]+)';
  if(new RegExp('^'+initialName+'(?:\\s*(?:[,;&]|and)\\s*'+initialName+')*[\\d*†‡.,\\s]*$').test(line))return true;
  if(/^(?:\(?[A-Z][A-Za-z’'-]+(?:\s+(?:et\s+al\.?|(?:and|&)\s+[A-Z][A-Za-z’'-]+))?\s*,?\s*\(?[12]\d{3}[a-z]?\)?[.,;)]*\s*)+$/.test(line))return true;
  return false;
}
function naturalEnglishWords(value:string){
  if(preservedBibliography(value))return [];
  const unprotected=value.normalize('NFKC').split(/\r?\n/).filter(line=>!protectedAuthorOrCitationLine(line)).join('\n')
    .replace(/(?:https?:\/\/|www\.)[^\s<>()]+/gi,' ')
    .replace(/\b[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}\b/g,' ')
    .replace(/\b(?:doi\s*:\s*)?10\.\d{4,9}\/[^\s<>]+/gi,' ')
    .replace(/\[[\d\s,;–—-]+\]/g,' ')
    .replace(/\b(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:com|org|net|edu|gov|io|[a-z]{2})(?:\/[^\s]*)?/gi,' ')
    .replace(/\b(?:doi|https?|www)\b/gi,' ');
  return (unprotected.match(/[A-Za-z][A-Za-z0-9_]*(?:[’'-][A-Za-z][A-Za-z0-9_]*)*/g)||[]).filter(word=>(word.replace(/[^A-Za-z]/g,'').length>=3||commonShortEnglishWords.has(word.toLowerCase()))&&!/[\d_]/.test(word)&&!/[a-z][A-Z]/.test(word)&&!(/^[A-Z]{2,5}$/.test(word))&&!scientificUnits.has(word.toLowerCase()));
}
function translatableEnglish(value:string){
  const words=naturalEnglishWords(value);if(words.length<2)return false;
  // Bare Title Case phrases can be proper names. Grammatical words provide
  // stronger evidence for a title or sentence than casing alone does.
  if(words.length<=3&&words.every(word=>/^[A-Z][a-z’'-]+$/.test(word))&&!words.some(word=>englishFunctionWords.has(word.toLowerCase())))return false;
  return true;
}
export function isResearchTranslationUntranslated(source:string,translation:string):boolean{
  if(!source.trim()||!translation.trim())return false;
  // A source already written mainly in Chinese may legitimately retain English
  // terminology. A lone OCR Han prefix is insufficient to qualify for this.
  const sourceHan=(source.match(/\p{Script=Han}/gu)||[]).length,sourceEnglishLetters=(source.match(/[A-Za-z]/g)||[]).length;
  if(sourceHan>=4&&sourceHan>=sourceEnglishLetters*.4)return false;
  if(!translatableEnglish(source))return false;
  // Exact equality is still untranslated when an OCR artifact contributes a
  // lone Han character, e.g. "本 Recall Comparison for field_name".
  if(comparable(source)===comparable(translation))return true;
  // A copied OCR Han prefix or a "translation:" label is not Chinese output.
  // English paraphrases also remain untranslated even when word order changes.
  const target=translation.replace(/^\s*(?:中文译文|翻译结果|译文|翻译)\s*[:：]\s*/,'');
  const targetHan=[...target.matchAll(/\p{Script=Han}/gu)].map(match=>match[0]);
  if(targetHan.some(char=>!source.includes(char)))return false;
  return translatableEnglish(target);
}







/** Short English axis/legend words also have to be translated when the source
 * has been located in a chart. Acronyms, units and scientific names may stand. */
export function isUntranslatedFigureLabel(source:string,translation:string) {
  if(isResearchTranslationUntranslated(source,translation))return true;
  return !/\p{Script=Han}/u.test(translation)&&comparable(source)===comparable(translation)&&
    /\b(?:accuracy|precision|recall|time|days?|months?|years?|weeks?|response|frequency|temperature|pressure|rate|mean|median|average|density|score|samples?|value|group|baseline|control|prediction|observed|training|testing|results?|weight|distance|length|height|loss|speed|dose|concentration|survival|probability)\b/i.test(source);
}
