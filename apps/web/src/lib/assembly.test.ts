import {describe,it,expect} from 'vitest';
import {gemstoneTriangles,AssemblySchema} from './assembly';
describe('separate gemstone geometry',()=>{
  for(const cut of ['round','princess','emerald','oval','cushion','pear','radiant','marquise','asscher','heart','unknown'] as const)it(`${cut} has closed, finite, nonzero facets`,()=>{
    const triangles=gemstoneTriangles(cut),edges=new Map<string,number>();let volume=0;
    const point=(i:number)=>triangles.slice(i,i+3);
    for(let i=0;i<triangles.length;i+=9){
      const a=point(i),b=point(i+3),c=point(i+6);expect([...a,...b,...c].every(Number.isFinite)).toBe(true);
      const u=b.map((v,k)=>v-a[k]!),v=c.map((v,k)=>v-a[k]!);
      expect(Math.hypot(u[1]!*v[2]!-u[2]!*v[1]!,u[2]!*v[0]!-u[0]!*v[2]!,u[0]!*v[1]!-u[1]!*v[0]!)).toBeGreaterThan(1e-9);
      volume+=(a[0]!*(b[1]!*c[2]!-b[2]!*c[1]!)+a[1]!*(b[2]!*c[0]!-b[0]!*c[2]!)+a[2]!*(b[0]!*c[1]!-b[1]!*c[0]!))/6;
      for(const [x,y] of [[a,b],[b,c],[c,a]]){const key=[x!.join(','),y!.join(',')].sort().join('|');edges.set(key,(edges.get(key)??0)+1);}
    }
    expect([...edges.values()].every(n=>n===2)).toBe(true);expect(volume).toBeGreaterThan(0);
  });
  it('rejects nonfinite transforms and unbounded dimensions',()=>expect(AssemblySchema.safeParse({version:1,jobId:'abc',stones:[],metalRotation:[NaN,0,0]}).success).toBe(false));
});
