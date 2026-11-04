/** Reading content is managed in the user's local library. */
export function localContentOnlyResponse(){
 return Response.json({error:'阅读资料保存在本机，请刷新阅读器。',code:'LOCAL_CONTENT_ONLY'}, {status:410,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
}
