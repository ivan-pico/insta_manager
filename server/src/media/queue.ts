import sharp from 'sharp';

/** Cola simple: ejecuta las tareas de una en una, en orden de llegada. */
export class SerialQueue {
  private tail: Promise<unknown> = Promise.resolve();
  private pending = 0;

  /** Nº de tareas en curso o esperando. */
  get size(): number {
    return this.pending;
  }

  run<T>(task: () => Promise<T>): Promise<T> {
    this.pending += 1;
    const result = this.tail.then(task, task);
    // La cola sigue aunque una tarea falle.
    this.tail = result.catch(() => undefined).finally(() => {
      this.pending -= 1;
    });
    return result;
  }
}

/** Ajusta libvips para un servidor pequeño: pocos hilos y sin caché de operaciones. */
export function configureSharp(opts: { concurrency: number; cache: boolean }): void {
  sharp.concurrency(opts.concurrency);
  sharp.cache(opts.cache);
}
