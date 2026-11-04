import './book-shelf.css';

type Props={format:string;title:string;author:string;seed:string;language?:'en'|'zh-CN';className?:string};
function coverTone(seed:string){let hash=2166136261;for(const character of seed)hash=Math.imul(hash^character.codePointAt(0)!,16777619);return (hash>>>0)%3;}
/** The two book modes share a cover so switching languages does not resize the shelf. */
export default function BookShelfCover({format,title,author,seed,language='en',className=''}:Props){
  return <div className={`reading-shelf-cover tone-${coverTone(seed)} ${className}`}><span className="reading-shelf-format shelf-format">{format}</span><h2 lang={language} title={title}>{title}</h2><span className="reading-shelf-author shelf-author">{author||'作者未注明'}</span></div>;
}
