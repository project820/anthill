import type { Route } from './app.ts';
import { ApiError, text } from './errors.ts';
import type { Realtime } from './realtime.ts';
import type { Principal } from './room-access.ts';
import type { Shelf } from './shelf.ts';
import type { Store } from './store.ts';
import { requestFrom, talkId } from './talk.ts';

const missing = () => new ApiError(400, '대화 번호를 확인해 주세요.');
function current() {
  const talk = requestFrom()?.talk;
  if (!talk) throw missing();
  return talk;
}

export function sketchOf(body: Record<string, unknown>, store:Store, hidden:ReadonlySet<string>) {
  if (body.sketch === undefined || body.sketch === false) return;
  const talk = body.sketch === true ? requestFrom()?.talk : talkId(body.sketch);
  if (!talk) {
    if (body.sketch !== true) throw missing();
    throw new ApiError(409, '대화 번호가 없습니다. 최근 대화 그림에서 골라 주세요.', { recent:store.talks.views(hidden).slice(0,5) });
  }
  const summary = body.summary ?? '';
  if (typeof summary !== 'string' || /[\r\n\u2028\u2029]/.test(summary) || [...summary].length > 200)
    throw new ApiError(400, '요약은 한 줄에 200자까지 쓸 수 있습니다.');
  return {talk,summary};
}

export function talkRoutes(route:(method:string, pattern:RegExp, handle:Route['handle'], human?:Route['human'])=>void,
  store:Store, shelf:Shelf, realtime:Realtime, remove:(id:string,user:Principal)=>void) {
  route('POST', /^\/sketches\/([^/]+)\/keep$/, ({params:[id],body}) => {
    store.flowHeader(id);
    if (body.project_id !== undefined && body.project_id !== null)
      shelf.command({action:'move', flow_id:id, project_id:body.project_id});
    else {
      store.transaction(() => store.talks.keep(id));
      realtime.projectsChanged();
    }
    return {ok:true};
  }, 'board');
  route('DELETE', /^\/talks\/([^/]+)$/, ({params:[id],query,user}) => {
    if (!talkId(id)) throw missing();
    // The conversation can draw while the person is asked. Only what they were shown goes.
    const shown = new Set(text(query.get('pages'),'pages').split(','));
    for (const flow of store.talks.pages(id)) if (shown.has(flow)) remove(flow,user);
    return {ok:true};
  }, 'board');
  route('POST', /^\/follow$/, ({body}) => {
    const talk = current(), id = text(body.flow_id,'flow_id');
    const doc = store.doc(id);
    if (!doc) throw new ApiError(404,'플로우를 찾을 수 없습니다.');
    realtime.follow(talk,doc);
    return {ok:true};
  });
  route('DELETE', /^\/follow$/, () => {
    realtime.endFollow(current());
    return {ok:true};
  });
  route('DELETE', /^\/flows\/([^/]+)\/followers\/([^/]+)$/, ({params:[id,talk]}) => {
    if (!talkId(talk)) throw missing();
    realtime.endFollow(talk,id);
    return {ok:true};
  }, 'board');
  route('GET', /^\/offers$/, () => ({on:store.setting('offers') ?? true}));
  route('POST', /^\/offers$/, ({body}) => {
    if (typeof body.on !== 'boolean') throw new ApiError(400, '그림을 먼저 권할지 선택해 주세요.');
    store.setSetting('offers',body.on);
    return {on:body.on};
  }, 'board');
}
