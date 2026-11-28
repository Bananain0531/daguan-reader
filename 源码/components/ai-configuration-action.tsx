'use client';

import {Button} from './ui/button';

export const OPEN_AI_CONFIGURATION = 'transight-open-ai-configuration';

export function AIConfigurationAction({error}: {error?: string}) {
  if (error !== undefined && !/API[ -]?Key|密钥/i.test(error)) return null;
  return <Button type="button" size="sm" variant="outline"
    onClick={() => window.dispatchEvent(new Event(OPEN_AI_CONFIGURATION))}>AI 设置</Button>;
}
