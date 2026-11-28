import {shelfCoverHash} from '@/lib/shelf-cover';
import './book-shelf.css';

type Props={format:string;title:string;author:string;seed:string;language?:'en'|'zh-CN';className?:string};
/** The two book modes share a cover so switching languages does not resize the shelf. */
export default function BookShelfCover({format,title,author,seed,language='en',className=''}:Props){
  return <div className={`reading-shelf-cover tone-${shelfCoverHash(seed) % 3} ${className}`}><span className="reading-shelf-format shelf-format">{format}</span><h2 lang={language} title={title}><span>{title}</span></h2><span className="reading-shelf-author shelf-author">{author||'作者未注明'}</span></div>;
}
