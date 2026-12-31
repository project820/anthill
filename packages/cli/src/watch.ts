import { watch } from '../../mcp/src/follow.ts';

export async function watchBoard(flow:string, talk:string, json:boolean) {
  const observer = watch(flow, talk, line => {
    console.log(json ? JSON.stringify({ok:true,data:line}) : line);
    return true;
  });
  const connected = await observer.ready;
  await observer.done;
  return connected;
}
