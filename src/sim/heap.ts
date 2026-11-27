/** Min-heap of (index, priority) using typed arrays. */
export class MinHeap {
  private items: Int32Array;
  private prio: Float64Array;
  size = 0;
  constructor(capacity: number) { this.items = new Int32Array(capacity); this.prio = new Float64Array(capacity); }
  clear() { this.size = 0; }
  push(item: number, p: number) {
    if (this.size >= this.items.length) {
      const ni = new Int32Array(this.items.length * 2); ni.set(this.items); this.items = ni;
      const np = new Float64Array(this.prio.length * 2); np.set(this.prio); this.prio = np;
    }
    let i = this.size++;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.prio[parent] <= p) break;
      this.items[i] = this.items[parent]; this.prio[i] = this.prio[parent]; i = parent;
    }
    this.items[i] = item; this.prio[i] = p;
  }
  peekPriority(): number { return this.prio[0]; }
  pop(): number {
    const top = this.items[0];
    const lastI = this.items[--this.size], lastP = this.prio[this.size];
    let i = 0;
    for (;;) {
      let c = 2 * i + 1;
      if (c >= this.size) break;
      if (c + 1 < this.size && this.prio[c + 1] < this.prio[c]) c++;
      if (this.prio[c] >= lastP) break;
      this.items[i] = this.items[c]; this.prio[i] = this.prio[c]; i = c;
    }
    this.items[i] = lastI; this.prio[i] = lastP;
    return top;
  }
}
