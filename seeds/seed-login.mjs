import { verifyAccount } from '../apps/api/src/registerAccount.js';

export async function requireSeedLogin(db,email,password,verify=verifyAccount) {
  const result = await verify(db,{email,password});
  if (result.status === 401) {
    throw new Error('Existing test account password does not match: '+email+'. Rerun with the original test login password. Existing passwords are not reset. / 既有測試帳號密碼不符，請輸入原本的測試登入密碼；不會重設舊密碼。');
  }
  if (result.status !== 200) throw new Error('Test login verification could not complete. Try again later. / 測試登入驗證未完成，請稍後重試。');
}
