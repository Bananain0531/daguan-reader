import {localContentOnlyResponse} from '@/lib/local-content-policy';
import {libraryUser,libraryResponse,libraryFailure} from '@/lib/library-api';
import {getReadingPreferences,ReadingPreferenceConflict} from '@/lib/reading-preferences-store';
import {ReadingPreferenceValidationError} from '@/lib/reading-preferences-types';
export const dynamic='force-dynamic';
async function owner(request:Request){const value=await libraryUser();const expected=request.headers.get('X-Reading-Owner');if(expected&&expected!==value)throw new ReadingPreferenceValidationError('登录账号已变化，请刷新后重试。',403);return value;}
function failure(error:unknown){if(error instanceof ReadingPreferenceConflict)return libraryResponse({error:error.message,...error.snapshot},409);if(error instanceof ReadingPreferenceValidationError)return libraryResponse({error:error.message},error.status);return libraryFailure(error);}
export async function GET(request:Request){try{return libraryResponse(await getReadingPreferences(await owner(request)));}catch(error){return failure(error);}}
export function PATCH(){return localContentOnlyResponse();}
