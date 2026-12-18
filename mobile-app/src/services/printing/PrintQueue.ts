import {
  PrintError,
  PrintJob,
  PrintJobStatus,
} from './types';

type QueueListener = (jobs: PrintJob[]) => void;

export class PrintQueue {
  private jobs: PrintJob[] = [];
  private listeners = new Set<QueueListener>();
  private maxSize: number;

  constructor(maxSize = 25) {
    this.maxSize = maxSize;
  }

  setMaxSize(maxSize: number) {
    this.maxSize = Math.max(1, maxSize);
  }

  list(): PrintJob[] {
    return [...this.jobs];
  }

  get(jobId: string): PrintJob | undefined {
    return this.jobs.find((job) => job.id === jobId);
  }

  enqueue(job: PrintJob): PrintJob {
    if (this.jobs.length >= this.maxSize) {
      throw new PrintError('QUEUE_OVERFLOW', `Print queue is full (max ${this.maxSize}).`);
    }
    const next = { ...job, status: 'queued' as PrintJobStatus };
    this.jobs.push(next);
    this.emit();
    return next;
  }

  update(jobId: string, patch: Partial<PrintJob>): PrintJob | undefined {
    const index = this.jobs.findIndex((job) => job.id === jobId);
    if (index < 0) return undefined;
    this.jobs[index] = { ...this.jobs[index], ...patch };
    this.emit();
    return this.jobs[index];
  }

  remove(jobId: string): void {
    this.jobs = this.jobs.filter((job) => job.id !== jobId);
    this.emit();
  }

  nextQueued(): PrintJob | undefined {
    return this.jobs.find((job) => job.status === 'queued' || job.status === 'retrying');
  }

  subscribe(listener: QueueListener): () => void {
    this.listeners.add(listener);
    listener(this.list());
    return () => this.listeners.delete(listener);
  }

  private emit() {
    const snapshot = this.list();
    this.listeners.forEach((listener) => listener(snapshot));
  }
}
