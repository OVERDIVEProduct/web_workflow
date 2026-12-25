import test from 'node:test';
import assert from 'node:assert/strict';
import { requireSeedLogin } from '../../../seeds/seed-login.mjs';

test('seed login preserves existing passwords and explains a mismatch without exposing secrets',async()=>{
  const db = {};
  await requireSeedLogin(db,'alice@test.com','private-input',async(connection,body)=>{
    assert.equal(connection,db);
    assert.deepEqual(body,{email:'alice@test.com',password:'private-input'});
    return {status:200};
  });
  await assert.rejects(requireSeedLogin(db,'alice@test.com','private-input',async()=>({status:401})),error=>{
    assert.match(error.message,/original test login password/);
    assert.doesNotMatch(error.message,/private-input/);
    return true;
  });
  await assert.rejects(requireSeedLogin(db,'alice@test.com','private-input',async()=>({status:429})),/Try again later/);
});
