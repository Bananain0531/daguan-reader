import {preprocessingBatches,estimatePreprocessCost} from '../lib/local-assist/preprocessing-core';
import {hashContent} from '../lib/content-index';
self.onmessage=async(event)=>{
  try{const {book,chapters}=event.data,batches=preprocessingBatches(book,chapters),revision=await hashContent(book.chapters);self.postMessage({batches,revision,estimate:estimatePreprocessCost(batches)});}
  catch{self.postMessage({error:'书籍索引准备失败，请重试。'});}
};
