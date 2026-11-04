import {localContentOnlyResponse} from '@/lib/local-content-policy';



export const dynamic='force-dynamic';
export function GET(){return localContentOnlyResponse();}
export function PATCH(){return localContentOnlyResponse();}
