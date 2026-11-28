"""Automatic laptop-side dispatch. Waiting does not execute GPU keepalive cells."""
import asyncio
from contextlib import AbstractContextManager
import time


def relay_scope(args):
    return {key: value for key, value in {'jobId': args.job_id, 'sessionId': args.session_id}.items() if value}


def waiting_message(args):
    if args.job_id:
        return f'Connected only to test {args.job_id[:8]}; other uploads are not being watched.'
    if args.session_id:
        return f'Connected only to study {args.session_id[:8]}; other studies are not being watched.'
    return 'Colab connected; automatically watching reviewed uploads from all image studies.'


async def dispatch(args, notebook, request, run_job, status, sleep=asyncio.sleep, monotonic=time.monotonic):
    idle_until = monotonic() + args.idle_minutes * 60
    while monotonic() < idle_until:
        response = request(args.app_url, {'action': 'claim', **relay_scope(args)})
        job = response.get('job')
        if job:
            try:
                await run_job(notebook, args.app_url, job)
            except Exception as error:
                # run_job has already recorded the failure. Continue only if the
                # same notebook is still usable; never retry a failed GPU job.
                ready = await notebook.execute("{'ready': callable(globals().get('jewel_start'))}")
                if not ready.get('ready'):
                    raise RuntimeError('Notebook setup was lost; reconnect after JEWEL_READY') from error
                status('ready', 'Previous test failed; ' + waiting_message(args))
            else:
                status('ready', waiting_message(args))
            idle_until = monotonic() + args.idle_minutes * 60
            if args.once:
                status('offline', 'Requested test finished; relay stopped')
                return
        else:
            # This wait is on the laptop. It does not touch Colab while idle.
            await sleep(3)
    status('offline', 'Relay stopped after inactivity; reconnect for more uploads')


class RelayAlreadyRunning(RuntimeError):
    pass


class SingleRelay(AbstractContextManager):
    """OS-held lock, automatically released even if the process crashes."""
    def __init__(self, path):
        self.path = path
        self.stream = None

    def __enter__(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.stream = self.path.open('a+b')
        self.stream.seek(0, 2)
        if self.stream.tell() == 0:
            self.stream.write(b'0'); self.stream.flush()
        self.stream.seek(0)
        try:
            if __import__('os').name == 'nt':
                import msvcrt
                msvcrt.locking(self.stream.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(self.stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as error:
            self.stream.close()
            raise RelayAlreadyRunning('A relay is already running. Use the existing connection.') from error
        return self

    def __exit__(self, *args):
        if self.stream is not None:
            self.stream.seek(0)
            if __import__('os').name == 'nt':
                import msvcrt
                msvcrt.locking(self.stream.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                import fcntl
                fcntl.flock(self.stream, fcntl.LOCK_UN)
            self.stream.close()

