import test from 'node:test';
import assert from 'node:assert/strict';
import { validateName, validateBoardName, checkNameResponse } from '../src/features/resourceNames.ts';
import { updatePreferences } from '../src/features/preferences/preferences.ts';

test('trim, case, unchanged legacy duplicate and different IDs',()=>{
  const scope = [{id:'a',name:'Alpha'},{id:'b',name:' ALPHA '},{id:'c',name:'C'}];
  assert.throws(()=>validateName(scope,' alpha ','c'),/此名稱已存在，請使用其他名稱/);
  validateName(scope,'Alpha','a');
  validateName(scope,'alpha','b');
});

test('personal, invited and project boards have distinct scopes',()=>{
  const own = {id:'a',name:'Alpha',isMine:true};
  const invited = {id:'b',name:'Beta',isMine:false,isDirectShare:true};
  const boards = [own,invited,{id:'c',name:'Gamma',projectId:'project'}];
  validateBoardName(boards,'Beta');
  validateBoardName(boards,'Alpha',undefined,invited);
  validateBoardName(boards,'Gamma','elsewhere');
  assert.throws(()=>validateBoardName(boards,' gamma ','project'),/此名稱已存在/);
  assert.throws(()=>validateBoardName(boards,'ALPHA'),/此名稱已存在/);
});

test('server conflicts from hidden or concurrent writes use current language',()=>{
  const conflict = () => checkNameResponse({code:'DUPLICATE_RESOURCE_NAME'});
  assert.throws(conflict,/此名稱已存在，請使用其他名稱/);
  updatePreferences({language:'en'});
  assert.throws(conflict,/This name already exists. Please use a different name./);
  checkNameResponse({code:'REVISION_CONFLICT'});
  updatePreferences({language:'zh-TW'});
});
