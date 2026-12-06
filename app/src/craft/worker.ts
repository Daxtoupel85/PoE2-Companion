// Runs the craft plans away from the interface thread (thousands of simulated crafts).
import { plan, type PlanInput } from "./plan";

self.onmessage = (e: MessageEvent<{ id: number; input: PlanInput }>) => {
  const { id, input } = e.data;
  try {
    const results = plan(input, (done) => self.postMessage({ id, progress: done }));
    self.postMessage({ id, results });
  } catch (err) {
    self.postMessage({ id, error: String(err) });
  }
};
