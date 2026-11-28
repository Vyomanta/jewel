import {describe,it,expect} from 'vitest';
import {maskIssue} from './mask-quality';
import type {Stone} from './lab-schema';
const stone={id:'G001',box:[527,396,741,625],contour:[[511,528],[547,574],[603,617],[664,615],[714,563],[733,508],[710,448],[655,411],[597,403],[545,442],[518,483]]} as Stone;
describe('mask location guard',()=>{
  it('rejects the actual misplaced contour that removed the shank',()=>expect(maskIssue(stone)).toContain('outside'));
  it('accepts the fallback ellipse and correctly located contours',()=>{expect(maskIssue({...stone,contour:[]})).toBeNull();expect(maskIssue({...stone,contour:[[420,550],[600,550],[600,720],[420,720]]})).toBeNull();});
});
