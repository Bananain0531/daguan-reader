import fs from 'node:fs';
import path from 'node:path';
const authFile=path.resolve('tmp/unified-ui-auth.json');
export async function restoreResearchAuth(context){
  if(!fs.existsSync(authFile))return false;
  const state=JSON.parse(fs.readFileSync(authFile,'utf8'));await context.addCookies(state.cookies);
  return true;
}
export async function waitResearchShelf(page){
  await page.locator('.research-shelf').waitFor({timeout:45000});
  await page.locator('.research-shelf[aria-busy="false"]').waitFor({timeout:45000});
}
export async function showResearchAssistant(page){
  if(await page.locator('.research-assistant').isVisible())return;
  const direct=page.getByRole('button',{name:'AI 助读',exact:true});
  if(await direct.count()){await direct.click();return;}
  await page.locator('.rpv-more-tools summary').click();await page.locator('.rpv-more-tools').getByRole('button',{name:'AI 助读',exact:true}).click();
}
export async function openResearchLibraryPaper(page,title){
  await page.getByRole('button',{name:'返回文献库',exact:true}).click();
  await page.locator('.research-shelf-open').filter({hasText:title}).click();
}
