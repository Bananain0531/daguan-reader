import {localContentOnlyResponse} from '@/lib/local-content-policy';



export const dynamic='force-dynamic';
type Context={params:Promise<{id:string}>};
export function GET(){return localContentOnlyResponse();}
export function POST(){return localContentOnlyResponse();}
