import {nativeAvailable} from '../native-api';

export async function prepareOfflineReader() {
  if (!nativeAvailable) throw new Error('请安装 App 后使用离线阅读。浏览器预览不会注册网页离线缓存。');
  // Native assets are packaged with the application. Registering the former
  // website's service worker would create a second, conflicting update cache.
}
