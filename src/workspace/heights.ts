/** Prefix heights for the visible preorder. Measured rows override the base
 * line estimate. Offsets and inverse lookups both take logarithmic time. */
export class Heights {
  private sums:Float64Array
  constructor(readonly count:number,readonly estimate:number) {
    this.sums=new Float64Array(count+1)
    for(let i=1;i<=count;i++) this.sums[i]=estimate*(i&-i)
  }
  top(rank:number) {
    let n=0
    for(let i=Math.min(rank,this.count);i>0;i-=i&-i) n+=this.sums[i]
    return n
  }
  at(pixel:number) {
    let rank=0
    for(let bit=2**Math.floor(Math.log2(this.count||1));bit;bit>>=1){
      const next=rank+bit
      if(next<=this.count && this.sums[next]<=pixel) {
        rank=next
        pixel-=this.sums[next]
      }
    }
    return Math.max(0,Math.min(rank,this.count-1))
  }
  set(rank:number,height:number) {
    if(rank<0 || rank>=this.count || !Number.isFinite(height) || height<=0) return
    const delta=height-(this.top(rank+1)-this.top(rank))
    for(let i=rank+1;i<=this.count;i+=i&-i) this.sums[i]+=delta
  }
}
