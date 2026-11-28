import type {Stone} from './lab-schema';

/** A contour can be confident yet refer to the wrong part of the photograph. */
export function maskIssue(stone:Stone):string|null{
  if(stone.contour.length<3)return null;
  const [y0,x0,y1,x1]=stone.box,marginX=(x1-x0)*.12,marginY=(y1-y0)*.12;
  const outside=stone.contour.filter(([x,y])=>x<x0-marginX||x>x1+marginX||y<y0-marginY||y>y1+marginY).length;
  if(outside/stone.contour.length>.2)return `${stone.id}: the removal outline falls outside the detected gemstone. Review its outline or reset it to the detected ellipse before reconstruction.`;
  return null;
}
