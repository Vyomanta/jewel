import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { exportVendorCadPackage } from './cad-exporter';

describe('exportVendorCadPackage (rhino3dm WASM)', () => {
  it('exports the exact saved cut, dimensions and orientation instead of recomputing placement',async()=>{
    const group=new THREE.Group();group.add(new THREE.Mesh(new THREE.TorusGeometry(.45,.05,16,48)));
    const saved={id:'G001',role:'center' as const,cut:'pear' as const,position:[.1,.52,.02] as [number,number,number],normal:[0,1,0] as [number,number,number],width:.02,length:.035,depth:.015,color:'#c81d66',surfaceSnapped:true,placementBasis:'observed' as const,rotationQuaternion:[0,Math.sin(.3),0,Math.cos(.3)] as [number,number,number,number]};
    const result=await exportVendorCadPackage({metalGroup:group,stones:[],verifiedPlaced:[saved],ringSizeUs:7,innerDiameterMm:17.35,targetMetal:'18K Rose Gold'});
    const bom=result.report.stones as Array<Record<string,unknown>>;
    expect(bom).toHaveLength(1);expect(bom[0]!.cut).toBe('pear');expect(bom[0]!.color).toBe('#c81d66');
    expect(bom[0]!.widthMm).toBeLessThan(.8); // catches the old silent 0.8 mm minimum
    expect(bom[0]!.rotationQuaternion).toBeTruthy();
  });
  it('generates and round-trip verifies a layered millimeter .3dm, watertight .stl, and vendor ZIP', async () => {
    const torus = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.05, 16, 48));
    const crown = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.24, 0.14));
    crown.position.set(0, 0.55, 0);
    const group = new THREE.Group();
    group.add(torus, crown);

    const result = await exportVendorCadPackage({
      metalGroup: group,
      stones: [
        {
          id: 'G001',
          label: 'Center cushion',
          role: 'center',
          cut: 'cushion',
          box: [200, 350, 500, 650],
          contour: [],
          dimensionsMm: { length: 7.2, width: 6.1, depth: 4.2 },
          confidence: 0.96,
        },
        {
          id: 'G002',
          label: 'Left trillion',
          role: 'shoulder',
          cut: 'trillion',
          box: [300, 200, 450, 340],
          contour: [],
          dimensionsMm: { length: 4.2, width: 4.2, depth: 2.6 },
          confidence: 0.92,
        },
      ],
      ringSizeUs: 7,
      innerDiameterMm: 17.35,
      targetMetal: '18K Yellow Gold',
    });

    expect(result.master3dmBytes.byteLength).toBeGreaterThan(5000);
    expect(result.stlBytes.byteLength).toBeGreaterThan(1000);
    expect(result.zipBytes.byteLength).toBeGreaterThan(5000);

    const rt = result.report.roundTrip3dm as {
      verified: boolean;
      millimetersConfirmed: boolean;
      layerCount: number;
      objectCount: number;
    };
    expect(rt.verified).toBe(true);
    expect(rt.millimetersConfirmed).toBe(true);
    expect(rt.layerCount).toBe(5);
    // Ring Rail + Symmetry Axis + Metal Editable + Reference Metal + 2 Stones + 2 Cutters = 8 objects
    expect(rt.objectCount).toBe(8);
  });
});
