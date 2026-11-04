import {localContentOnlyResponse} from '@/lib/local-content-policy';
import {libraryUser,libraryResponse} from '@/lib/library-api';
import {getBook} from '@/lib/library-store';
import {getReadingCutoff} from '@/lib/analysis-store';
import {analysisFailure} from '@/lib/analysis-api';
import {AnalysisError,validateCutoff} from '@/lib/analysis-material';


export const dynamic = 'force-dynamic';
export async function GET(request: Request) {
  try {const owner = await libraryUser(), id = new URL(request.url).searchParams.get('bookId'); if (!id || id.length > 100) throw new AnalysisError('书籍无效。'); const {book} = await getBook(owner, id); const cutoff = await getReadingCutoff(owner, id); if (cutoff) validateCutoff(book, cutoff); return libraryResponse({cutoff});}
  catch (error) {return analysisFailure(error);}
}
export function PUT(){return localContentOnlyResponse();}
