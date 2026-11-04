import {localContentOnlyResponse} from '@/lib/local-content-policy';




export const dynamic='force-dynamic';
type Context={params:Promise<{id:string;uploadId:string;index:string}>};
export function PUT(){return localContentOnlyResponse();}
