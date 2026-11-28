export type BookImageAsset={id:string;data:string;width:number;height:number};
export type BookIllustration={imageId:string;beforeParagraph:number;alt?:string;kind?:'image'|'pdf-page'};
export type Chapter={id:string;title:string;paragraphs:string[];illustrations?:BookIllustration[];kind?:'information'|'heading'|'content'};
export type ReaderBook={id:string;title:string;author:string;format:string;chapters:Chapter[];assets?:BookImageAsset[];metadata?:{identifier?:string;language?:string;publisher?:string;translator?:string}};
export const sampleBookId = 'leafread-original';
export const previewExamplesEnabled = import.meta.env?.PROD !== true;
export const sampleBook:ReaderBook={id:sampleBookId,title:'The Letter by the River',author:'Transight · 原创示例',format:'EPUB',chapters:[
{id:'chapter-1',title:'The Unopened Letter',paragraphs:[
'Mara stood on the bank of the river, holding a letter she had promised not to open. The morning light fell across the water, turning every small wave into a silver line.',
'For ten years, her brother had sent her a postcard every summer. This year, there was only an envelope. It had no return address, and the handwriting on the front was not his.',
'She had nearly left it on the kitchen table. But something about its weight made her hesitate. There was an object inside, small and hard, that moved when she shook it.',
'Across the river, the old station clock struck nine. A man in a grey coat was waiting beside the bridge. He raised his hand when he saw her, as if they had agreed to meet.',
'Mara looked at the envelope again. On its back, in tiny letters, someone had written: Trust the river, not the road. She slipped it into her pocket and took a step towards the bridge.',
'The man did not move. Between them, the river carried a fallen branch slowly downstream. Mara wondered whether a promise could still be kept after the person who asked for it had disappeared.']},
{id:'chapter-2',title:'The Man at the Bridge',paragraphs:[
'The stranger was younger than Mara had expected. He carried a notebook with a blue cover, and his shoes were wet. When she reached the bridge, he held out a photograph.',
'It showed her brother standing outside the old station. Beside him was a woman Mara did not recognise. The photograph had been taken three days earlier.',
'Your brother asked me to give you this, the man said. He wants you to know that he is safe. But you must read the letter before you go any further.',
'Mara shook her head. She had promised to wait until Sunday, and it was only Friday. The man closed his notebook. Then you will have to choose which promise matters more, he said.',
'A train passed on the far side of the river. For a moment, neither of them could hear the other speak. When the noise faded, Mara noticed a small brass key in the photograph.']},
{id:'chapter-3',title:'A Small Brass Key',paragraphs:[
'On Sunday morning, Mara opened the envelope. The object inside was the brass key from the photograph. A single sheet of paper was wrapped around it.',
'Her brother had written about a room above the station, where their mother had kept her paintings. He had found it by accident while helping the station owner repair a window.',
'The strange handwriting belonged to the owner. Her brother had hurt his hand while moving a frame, so she had addressed the envelope for him. There was no mystery in that part of the story.',
'But the room itself was full of surprises. On the wall hung a painting of the river, with two children standing on its bank. Mara recognised her own red coat immediately.',
'She understood at last why her brother had asked her to wait. Sunday was their mother’s birthday. He was standing by the window when she arrived, holding two cups of tea.']}]};
export const sampleDictionary:Record<string,{meaning:string;phonetic?:string}>={
bank:{meaning:'n. 河岸；银行\nv. 把钱存入银行；使飞机倾斜',phonetic:'/bæŋk/'},light:{meaning:'n. 光；灯\nadj. 轻的；浅色的\nv. 点燃',phonetic:'/laɪt/'},letter:{meaning:'n. 信；字母',phonetic:'/ˈletə(r)/'},envelope:{meaning:'n. 信封',phonetic:'/ˈenvələʊp/'},hesitate:{meaning:'v. 犹豫；迟疑',phonetic:'/ˈhezɪteɪt/'},promise:{meaning:'n. 承诺；诺言\nv. 承诺；答应',phonetic:'/ˈprɒmɪs/'},promised:{meaning:'v. 承诺；答应（promise 的过去式 / 过去分词）'},struck:{meaning:'v. 敲响；击打（strike 的过去式 / 过去分词）'},branch:{meaning:'n. 树枝；分支；分店',phonetic:'/brɑːntʃ/'},downstream:{meaning:'adv. 向下游；顺流而下',phonetic:'/ˌdaʊnˈstriːm/'},brass:{meaning:'n. 黄铜\nadj. 黄铜制的',phonetic:'/brɑːs/'},recognise:{meaning:'v. 认出；认可',phonetic:'/ˈrekəɡnaɪz/'},mystery:{meaning:'n. 谜；神秘的事物',phonetic:'/ˈmɪstri/'},river:{meaning:'n. 河；河流',phonetic:'/ˈrɪvə(r)/'}};
