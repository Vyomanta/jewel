export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(){return Response.json({verificationProtocol:2,analysisRecoveryVersion:1,visionConfigured:!!process.env.GEMINI_API_KEY,visionModel:process.env.GEMINI_MODEL??null,colab:'interactive_notebook'},{headers:{'Cache-Control':'no-store'}});}
