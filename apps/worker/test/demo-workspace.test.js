import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { demoBoards, demoMembers, demoProjects, demoTeams } from '../../../seeds/demo-workspace.js';
import { demoSnapshot } from '../../../seeds/demo-comments.js';
import { verifiedCommentAccount } from '../../api/src/boardModules/commentProjection.js';
import { exportBoardTransfer, parseBoardTransfer, remapBoardGraph } from '../../api/src/boardModules/boardTransfer.js';
import { boardModuleRegistry } from '../../api/src/boardModules/moduleRegistry.js';
import { splitReactFlowBoardGraph } from '../../api/src/boardModules/reactFlowBoardGraph.js';
import { checkDispatch } from '../../../seeds/demo-graphs.js';
import { checkAutomation, sampleData } from '../../../seeds/demo-automation.js';

const workflowBoards = new Map([
  ['manualTrigger', ['live', 'offline', 'testReport', 'expenses']],
  ['webhookTrigger', ['highOrder', 'batch', 'signup', 'incident']],
  ['scheduleTrigger', ['commute', 'stock', 'sales', 'registrationStats']],
].flatMap(([type, keys]) => keys.map(key => [key, type])));
const [owner, editor] = demoMembers.map(member => ({ ...member, id: randomUUID() }));

test('Demo keeps A, B and C in the same roles across four teams and eight projects', () => {
  assert.equal(demoMembers.length, 5);
  assert.equal(new Set(demoMembers.map(m => m.email)).size, 5);
  assert.equal(new Set(demoTeams.map(t => t.id)).size, 4);
  assert.equal(new Set(demoProjects.map(p => p.id)).size, 8);
  assert.deepEqual(demoTeams.map(team => [team.id.slice(-4), team.name]), [
    ['0151','城市單車營運團隊'], ['0153','星選電商團隊'], ['0154','旅行社國內旅遊部'], ['0155','OVERDRIVE 開發團隊'],
  ]);
  for (const team of demoTeams) {
    assert.equal(team.owner, 0);
    assert.deepEqual(team.roles.slice(0, 3), ['擁有者', '編輯者', '檢視者']);
    assert.equal(team.roles[3], ['0153', '0154'].includes(team.id.slice(-4)) ? '編輯者' : undefined);
    assert.equal(team.roles[4], undefined);
    const projects = demoProjects.filter(p => p.team === team);
    assert.equal(projects.length, 2);
    assert.deepEqual(projects.map(p => demoBoards.filter(b => b.project === p).length).sort(), [2, 4]);
  }
});

test('Demo keeps the original city IDs, reserves retired IDs and contains 30 comment threads', () => {
  assert.equal(demoBoards.length, 28);
  assert.equal(new Set(demoBoards.map(board => board.id)).size, 28);
  assert.equal(new Set(demoBoards.map(board => board.key)).size, 28);
  const keys = new Map(demoBoards.map(b => [b.id, b.key]));
  const prefix = 'board-1766000000000-oddemo';
  assert.deepEqual(['01', '02', '03'].map(n => keys.get(prefix + n)), ['live', 'discussion', 'offline']);
  for (const retired of ['08', '12']) assert.ok(!keys.has(prefix + retired));
  for (const key of workflowBoards.keys()) assert.ok(demoBoards.some(b => b.key === key));
  assert.equal(demoBoards.filter(b => !b.project).length, 4);
  assert.ok(demoBoards.every(b => b.project ? b.threads.length > 0 : b.threads.length === 0));
  assert.equal(demoBoards.flatMap(board => board.threads).length, 30);
  assert.deepEqual(demoBoards.filter(b => b.restricted).map(b => b.key), ['discussion']);
  assert.equal(workflowBoards.size, 12);
  const projects = {
    '0152': ['live', 'commute', 'offline', 'discussion'],
    '0153': ['research', 'journey'],
    '0154': ['planning', 'checkout'],
    '0155': ['highOrder', 'batch', 'stock', 'sales'],
    '0156': ['eventMap', 'signup', 'registrationStats', 'timeline'],
    '0157': ['marketing', 'assets'],
    '0158': ['architecture', 'login', 'progress', 'incident'],
    '0159': ['presentation', 'testReport'],
    personal: ['plan', 'tasks', 'ideas', 'expenses'],
  };
  for (const [suffix, expected] of Object.entries(projects)) {
    const boards = demoBoards.filter(b => (b.project?.id.slice(-4) ?? 'personal') === suffix);
    assert.deepEqual(boards.sort((a,b) => a.name.localeCompare(b.name)).map(b => b.key), expected);
  }
  for (const board of demoBoards) {
    assert.equal(board.priority, board.key === 'offline' ? 'low' : workflowBoards.has(board.key) ? 'high' : 'medium');
  }
});

test('itinerary matches each forecast and live decisions are left to the presenters', () => {
  const board = key => demoBoards.find(b => b.key === key);
  const notes = key => board(key).graph().nodes
    .filter(node => node.data.config.kind === 'sticky').map(node => node.data.label);
  const itinerary = notes('assets');
  for (const [i, period] of sampleData('registrationStats').periods.entries()) {
    const text = itinerary[[0, 0, 1, 2][i]];
    assert.ok(text.includes(period.town + ' ' + period.activity));
    assert.ok(text.includes(period.startTime.slice(11, 16) + '～' + period.endTime.slice(11, 16)));
  }
  assert.deepEqual(notes('eventMap'), ['已付款 __ 人', '待付款 __ 人', '是否保留車位']);
  assert.equal(notes('timeline')[0], '第二天下午梅花湖散步');
  assert.ok(!board('timeline').threads.some(t => t.question.includes('二十三') || t.reply.includes('我先問場地')));
  assert.match(notes('discussion')[0], /待確認調度量/);
});

test('Demo canvas objects leave room for every workflow node and its branches', () => {
  for (const board of demoBoards) {
    const { nodes } = board.graph();
    // Default task cards are 132 × 112. Text, shapes and notes carry explicit widths.
    const bounds = nodes.map(({ id, position: { x, y }, width = 132, height = 112 }) =>
      ({ id, x, y, right: x + width, bottom: y + height }));
    for (const [i, a] of bounds.entries()) {
      for (const b of bounds.slice(i + 1)) {
        assert.ok(a.right <= b.x || b.right <= a.x || a.bottom <= b.y || b.bottom <= a.y,
          `${board.key} overlaps ${a.id} and ${b.id}`);
      }
    }
  }
});

for (const board of demoBoards) {
  test(`Demo ${board.key} keeps its canvas and workflow on import and leaves discussions on the original`, async () => {
    const { projectedGraph, comments, verifiedAuthors } = demoSnapshot(board.id, board.graph(), board.threads, owner, editor);
    const file = JSON.stringify(exportBoardTransfer({ board, graph: projectedGraph }));
    const { graph, modules: { canvas, workflow } } = await parseBoardTransfer(JSON.parse(file), boardModuleRegistry);

    // Import can reorder canvas and workflow elements. Compare the contents before assigning new IDs.
    assert.deepEqual(new Set(graph.nodes), new Set(projectedGraph.nodes));
    assert.deepEqual(new Set(graph.edges), new Set(projectedGraph.edges));
    const restored = remapBoardGraph(graph);
    const ids = new Set(restored.nodes.map(node => node.id));
    assert.equal(ids.size, projectedGraph.nodes.length);
    assert.ok(graph.nodes.every(node => !ids.has(node.id)));
    assert.deepEqual(restored.nodes.map(node => node.data.label), graph.nodes.map(node => node.data.label));
    assert.ok(restored.edges.every(edge => ids.has(edge.source) && ids.has(edge.target)));
    for (const kind of ['shape', 'sticky', 'text']) {
      assert.ok(canvas.objects.some(node => node.data.config.kind === kind && node.data.label.trim()), kind);
    }
    assert.equal(canvas.objects.filter(n => n.data.config.kind === 'sticky').length, 3);
    if (workflowBoards.has(board.key)) {
      assert.deepEqual(workflow.nodes.filter(node => node.type.endsWith('Trigger')).map(node => node.type),
        [workflowBoards.get(board.key)]);
      assert.ok(workflow.nodes.some(node => node.type === 'output'));
      assert.ok(workflow.edges.length);
      const verify = ['live', 'commute', 'offline'].includes(board.key) ? checkDispatch : checkAutomation;
      await verify(board.key, splitReactFlowBoardGraph(projectedGraph).workflow);
      await verify(board.key, splitReactFlowBoardGraph(restored).workflow);
    } else {
      assert.equal(workflow.nodes.length, 0);
      assert.equal(splitReactFlowBoardGraph(restored).workflow.nodes.length, 0);
    }

    assert.equal(comments.length, board.threads.length * 2);
    for (const thread of board.threads) {
      const note = canvas.objects.find(node => node.id === thread.note);
      assert.equal(note.data.config.kind, 'sticky');
      const root = comments.find(row => row.body === thread.question && row.thread_id === row.comment_id);
      const reply = comments.find(row => row.thread_id === root.comment_id && row.body === thread.reply);
      assert.equal(verifiedCommentAccount(root, verifiedAuthors), owner.id);
      assert.equal(verifiedCommentAccount(reply, verifiedAuthors), editor.id);
      assert.equal(Boolean(root.resolved), Boolean(thread.resolved));
      assert.ok(root.point_x >= note.position.x && root.point_x <= note.position.x + note.width);
      assert.ok(root.point_y >= note.position.y && root.point_y <= note.position.y + note.height);
      assert.ok(!file.includes(thread.question) && !file.includes(thread.reply));
    }
  });
}
