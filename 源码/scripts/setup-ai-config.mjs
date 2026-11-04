import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
const destination = fileURLToPath(new URL('../.dev.vars', import.meta.url));
const template = '# Transight 本地 DeepSeek 配置（此文件不会上传或包含在源码包中）\n# 将 API Key 粘贴在下面的双引号内部，然后保存。不要发到聊天里。\nDEEPSEEK_API_KEY=""\nDEEPSEEK_MODEL="deepseek-flash"\n';
try {fs.writeFileSync(destination, template, {encoding:'utf8', flag:'wx'}); console.log('本地配置文件已创建：.dev.vars');}
catch (error) {if (error.code !== 'EEXIST') throw error; console.log('本地配置文件已存在，保留原有内容。');}
