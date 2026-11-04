import {localContentOnlyResponse} from '@/lib/local-content-policy';














export const dynamic = 'force-dynamic';
export function POST(){return localContentOnlyResponse();}
