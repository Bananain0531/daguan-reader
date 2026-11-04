import {readerAccount} from '@/lib/account-user';
import ChineseReader from '@/components/chinese-reader';
import type {Metadata} from 'next';
export const metadata:Metadata={title:'Transight · 中文阅读',description:'自主导入中文书籍，沉浸阅读、划线批注，并结合原文进行 AI 解读与问答。'};
export const dynamic='force-dynamic';
export default async function ChinesePage(){
  const account=await readerAccount();
  return <ChineseReader key={account?.id||'guest'} account={account}/>;
}
