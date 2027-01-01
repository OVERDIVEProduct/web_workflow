import { demoStationRequest } from '../../../../../../packages/shared/src/demoSample.js';
import type { WorkflowNode } from '../types/workflow';

export function supportsSample(nodes: WorkflowNode[]) {
  return Boolean(demoStationRequest(nodes));
}
