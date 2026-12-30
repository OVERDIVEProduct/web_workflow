import test from 'node:test';
import assert from 'node:assert/strict';
import { HttpRequestError, requestFailureKey, retryAt } from '../src/features/errors/requestFailure.ts';
import { resourceRoute } from '../src/features/errors/resourceRoute.ts';
import { pageLoginUrl, safePageReturn } from '../src/features/errors/loginReturn.ts';
import { translations, t } from '../src/features/preferences/translations.ts';
import { paymentErrorKey } from '../src/features/payments/orderPresentation.ts';
import { sharingFailure } from '../src/features/workflow/sharingFeedback.ts';

test('HTTP, network and invitation errors have distinct, complete bilingual messages', () => {
  const expected = new Map([[401,'requestSignIn'],[403,'requestForbidden'],[404,'pageNotFound'],[409,'requestConflict'],
    [410,'requestGone'],[429,'requestRateLimited'],[500,'requestServerError'],[502,'requestGatewayError'],
    [503,'requestUnavailable'],[504,'requestGatewayTimeout']]);
  for (const [status,key] of expected) {
    assert.equal(requestFailureKey({status}), key);
    for (const language of ['zh-TW','en']) {
      assert.equal(typeof translations[language][key], 'string');
      assert.notEqual(t(language,key), key);
      assert(t(language,key).length > 0);
    }
  }
  assert.equal(requestFailureKey(new TypeError('network')), 'requestNetwork');
  assert.equal(requestFailureKey(new DOMException('timeout','TimeoutError')), 'requestTimeout');
  assert.equal(requestFailureKey({status:404}, true), 'requestInvitationGone');
  assert.equal(requestFailureKey({status:410}, true), 'requestInvitationGone');
  assert.equal(paymentErrorKey({},403,'orderLoadError'),'requestForbidden');
  assert.equal(paymentErrorKey({},429,'orderLoadError'),'requestRateLimited');
  assert.equal(paymentErrorKey({},503,'orderLoadError'),'requestUnavailable');
  assert.match(sharingFailure('accept',{status:404},'en'), /invitation.*unavailable/i);
  assert.match(sharingFailure('save',{status:409},'en'), /latest data/);
});

test('Retry-After supports seconds and HTTP dates, rejects invalid input and is bounded', () => {
  const now = Date.UTC(2026,0,1);
  assert.equal(retryAt('30',now), now + 30_000);
  assert.equal(retryAt(new Date(now + 60_000).toUTCString(),now), now + 60_000);
  assert.equal(retryAt('999999999999',now), now + 86_400_000);
  assert.equal(retryAt(null,now), undefined);
  assert.equal(retryAt('invalid',now), undefined);
  const issue = new HttpRequestError(new Response('{}',{status:429,headers:{'Retry-After':'30'}}));
  assert.equal(issue.status,429);
  assert(issue.retryAt > Date.now());
});

test('resource checks cover all seven pages, use read endpoints and require operation permissions only where needed', () => {
  const cases = [
    ['/workflows/board','/api/boards/board/access',undefined],
    ['/projects/project/boards','/api/projects/project',undefined],
    ['/projects/project/members','/api/projects/project','canManageMembers'],
    ['/projects/project/edit','/api/projects/project','canManage'],
    ['/teams/team/projects','/api/teams/team',undefined],
    ['/teams/team/members','/api/teams/team','canManage'],
    ['/orders/order','/api/orders/order',undefined],
  ];
  for (const [path,endpoint,permission] of cases) {
    const route = resourceRoute(path);
    assert.equal(route.endpoint,endpoint);
    assert.equal(route.permission,permission);
  }
  assert.equal(resourceRoute('/workflows/a%20b').endpoint,'/api/boards/a%20b/access');
  assert.equal(resourceRoute('/workflows/a%2Fb').endpoint,'/api/boards/a%2Fb/access');
  for (const path of ['/teams','/orders','/workflows','/demo','/demo/room','/contact','/unknown']) assert.equal(resourceRoute(path),undefined);
});

test('login return preserves resource URL and query without allowing external redirects or authentication loops', () => {
  for (const path of ['/workflows/board?comment=thread','/projects/project/edit','/teams/team/members','/orders?status=paid&page=2']) {
    assert.equal(safePageReturn(path),path);
    assert.equal(new URL(pageLoginUrl(path),'https://example.test').searchParams.get('returnTo'),path);
  }
  for (const path of [null,'https://evil.test','//evil.test','/\\evil.test','/login','/REGISTER','/unknown','/orders/../../settings','/orders#fragment','/contact\n']) {
    assert.equal(safePageReturn(path),null,path);
  }
});
