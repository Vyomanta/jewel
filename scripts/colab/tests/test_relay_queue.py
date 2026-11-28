import importlib.util
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock,Mock

spec=importlib.util.spec_from_file_location('relay_queue',Path(__file__).resolve().parents[2]/'utilities/relay_queue.py')
queue=importlib.util.module_from_spec(spec);spec.loader.exec_module(queue)

class StopTest(Exception):
    pass

class RelayQueueTests(unittest.IsolatedAsyncioTestCase):
    def args(self,**kw):
        return SimpleNamespace(**{'idle_minutes':30,'app_url':'http://127.0.0.1:3100','job_id':None,'session_id':None,'once':False,**kw})

    async def test_automatic_loop_handles_two_studies_without_restarting(self):
        first={'id':'one','sessionId':'study-one'};second={'id':'two','sessionId':'study-two'}
        request=Mock(side_effect=[{'job':first},{'job':second},StopTest()]);run=AsyncMock();status=Mock()
        with self.assertRaises(StopTest):
            await queue.dispatch(self.args(),None,request,run,status,monotonic=lambda:0)
        self.assertEqual(run.await_count,2)
        self.assertTrue(all(call.args[1]=={'action':'claim'} for call in request.call_args_list))
        self.assertFalse(any(call.args[0]=='offline' for call in status.call_args_list))

    async def test_failed_test_does_not_block_next_upload_when_notebook_is_healthy(self):
        request=Mock(side_effect=[{'job':{'id':'one'}},{'job':{'id':'two'}},StopTest()]);run=AsyncMock(side_effect=[RuntimeError('bad mesh'),None])
        notebook=SimpleNamespace(execute=AsyncMock(return_value={'ready':True}))
        with self.assertRaises(StopTest):
            await queue.dispatch(self.args(),notebook,request,run,Mock(),monotonic=lambda:0)
        self.assertEqual(run.await_count,2);notebook.execute.assert_awaited_once()

    async def test_once_remains_an_explicit_diagnostic_option(self):
        request=Mock(return_value={'job':{'id':'one'}});run=AsyncMock()
        await queue.dispatch(self.args(once=True,job_id='one'),None,request,run,Mock(),monotonic=lambda:0)
        request.assert_called_once_with('http://127.0.0.1:3100',{'action':'claim','jobId':'one'})

    async def test_idle_poll_does_not_execute_notebook_cells(self):
        notebook=SimpleNamespace(execute=AsyncMock());request=Mock(return_value={'job':None});sleep=AsyncMock(side_effect=StopTest())
        with self.assertRaises(StopTest):
            await queue.dispatch(self.args(),notebook,request,AsyncMock(),Mock(),sleep=sleep,monotonic=lambda:0)
        notebook.execute.assert_not_called()

    def test_lock_prevents_duplicate_relays_and_is_released(self):
        with tempfile.TemporaryDirectory() as directory:
            lock=Path(directory)/'relay.lock'
            with queue.SingleRelay(lock):
                with self.assertRaises(queue.RelayAlreadyRunning):
                    with queue.SingleRelay(lock):
                        pass
            with queue.SingleRelay(lock):
                pass

if __name__=='__main__':
    unittest.main()
