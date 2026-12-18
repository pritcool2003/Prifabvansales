import { HealthReport } from './types';

export interface HealthCheckService {
  runAll(): Promise<HealthReport>;
  run(name: string): Promise<HealthReport>;
}
