import {afterEach, expect, it, vi} from 'vitest';
import sharp from 'sharp';
import {verifySemimountImage} from './flux-verify';

const generate = vi.hoisted(()=>vi.fn());
vi.mock('@google/genai',()=>({GoogleGenAI:class {models={generateContent:generate};}}));
afterEach(()=>vi.unstubAllEnvs());

it('sends identical evidence to a fallback when the first critic truncates its JSON',async ()=>{
  vi.stubEnv('GEMINI_API_KEY','test');vi.stubEnv('GEMINI_CRITIC_MODEL','model-a');vi.stubEnv('GEMINI_FALLBACK_MODEL','model-b');
  const image=await sharp({create:{width:10,height:20,channels:3,background:'white'}}).png().toBuffer();
  const rejected={hallucinationDetected:true,diamondsRemoved:0,metalColorMatch:2,headAndProngFidelity:1,shankAndHoleIntact:2,backgroundClean:2,
    defects:['Residual diamonds'],refinedFluxPrompt:'Preserve the exact settings and expose empty stone seats.'};
  generate.mockResolvedValueOnce({text:'{"diamondsRemoved":',candidates:[{finishReason:'MAX_TOKENS'}]})
    .mockResolvedValueOnce({text:JSON.stringify(rejected)});
  const verdict=await verifySemimountImage(image,image,'Remove diamonds','earring');
  expect(verdict).toMatchObject({pass:false,totalScore:4,usage:{model:'model-b'}});
  expect(generate.mock.calls.map(([call])=>call.model)).toEqual(['model-a','model-b']);
  expect(generate.mock.calls[0]![0].contents).toEqual(generate.mock.calls[1]![0].contents);
});
