"""AstrBot adapter for the read-only QQ Official group-message ingress plugin.

This plugin has exactly one job: copy eligible QQ Official *group* messages into
the local desktop application's spool and let a background worker deliver them.
It never calls a send API, never registers a command/tool/LLM hook, and calls
``event.stop_event()`` at the end of every handler invocation so AstrBot does
not proceed to an automatic reply or command.

Environment variables (read from the AstrBot process):
  CHAT_TODO_INGRESS_URL     base URL, e.g. http://127.0.0.1:12345
  CHAT_TODO_INGRESS_TOKEN   bearer token for POST {URL}/v1/messages
  CHAT_TODO_POLICY_FILE     JSON policy file; re-read for every event
  CHAT_TODO_SPOOL_DIR       durable at-least-once spool directory
"""

from __future__ import annotations

import asyncio
import os
import sys
from pathlib import Path

from astrbot.api.event import AstrMessageEvent, filter
from astrbot.api.star import Context, Star

try:  # Loaded by AstrBot as ``data.plugins.chat_todo_ingress.main``.
    from . import ingress_core as core
except ImportError:  # Direct import in compatibility tests / manual tooling.
    _PLUGIN_DIR = str(Path(__file__).resolve().parent)
    if _PLUGIN_DIR not in sys.path:
        sys.path.insert(0, _PLUGIN_DIR)
    import ingress_core as core


class Main(Star):
    """Read-only ingress plugin for QQ Official group messages."""

    def __init__(self, context: Context) -> None:
        super().__init__(context)
        self._spool: core.SpoolStore | None = None
        self._worker: core.DeliveryWorker | None = None
        self._worker_task: asyncio.Task[None] | None = None
        self._terminating = False
        self._configure_runtime()
        # AstrBot normally instantiates plugins inside the running event loop.
        # If it does not, the first event will start the worker instead, while
        # existing spool files still wait safely for the next restart.
        self._ensure_worker_task()

    # ------------------------------------------------------------------
    # Runtime wiring
    # ------------------------------------------------------------------

    @staticmethod
    def _env(name: str) -> str:
        value = os.environ.get(name)
        return value if isinstance(value, str) else ""

    def _configure_runtime(self) -> None:
        """Create the spool/worker once from the current environment."""
        if self._spool is None:
            spool_dir = self._env("CHAT_TODO_SPOOL_DIR").strip()
            if spool_dir:
                try:
                    self._spool = core.SpoolStore(spool_dir)
                except (OSError, ValueError):
                    self.logger.warning("Ingress spool directory is invalid; events cannot be recorded.")

        if self._spool is not None and self._worker is None:
            endpoint = self._env("CHAT_TODO_INGRESS_URL").strip()
            token = self._env("CHAT_TODO_INGRESS_TOKEN")
            if endpoint and token:
                try:
                    self._worker = core.DeliveryWorker(
                        self._spool,
                        endpoint=endpoint,
                        token=token,
                        logger=self.logger,
                    )
                except ValueError as error:
                    self.logger.warning(
                        "Ingress delivery configuration is invalid (%s); events will stay spooled.",
                        type(error).__name__,
                    )

    def _ensure_worker_task(self) -> None:
        if self._terminating or self._worker is None or self._worker_task is not None:
            return
        try:
            loop = asyncio.get_running_loop()
        except RuntimeError:
            # No loop yet (e.g. a synchronous test): the event handler will call
            # this again from inside the loop.
            return
        self._worker_task = loop.create_task(
            self._run_worker_forever(),
            name="chat_todo_ingress_worker",
        )

    async def _run_worker_forever(self) -> None:
        """Own the single background worker; transient errors must not kill it."""
        while not self._terminating and self._worker is not None:
            try:
                await self._worker.run_forever()
                return
            except asyncio.CancelledError:
                raise
            except Exception as error:
                self.logger.warning(
                    "Ingress spool worker stopped unexpectedly (%s); restarting.",
                    type(error).__name__,
                )
                try:
                    await asyncio.sleep(1.0)
                except asyncio.CancelledError:
                    raise

    # ------------------------------------------------------------------
    # AstrBot event handler
    # ------------------------------------------------------------------

    @filter.platform_adapter_type(
        filter.PlatformAdapterType.QQOFFICIAL, priority=sys.maxsize
    )
    @filter.event_message_type(
        filter.EventMessageType.GROUP_MESSAGE, priority=sys.maxsize
    )
    async def handle_qq_official_group_message(
        self, event: AstrMessageEvent
    ) -> None:
        """Spool one QQ Official group event and stop AstrBot's event pipeline.

        The policy file is re-read for every event.  Enabled groups carry the
        message body; all other conversations produce only a metadata-only
        ``conversation_seen`` payload.  No reply is ever sent here.
        """
        try:
            # The QQ Official adapter also labels guild-channel messages as
            # GROUP_MESSAGE; only ordinary groups (raw group_openid present) are
            # ingested.  The finally block still stops those unrelated events
            # from falling through to AstrBot's automatic reply pipeline.
            if not core.is_ordinary_qq_group(event):
                return

            policy_path = self._env("CHAT_TODO_POLICY_FILE").strip()
            policy = core.load_policy(policy_path or None)
            payload = core.event_to_payload(event, policy)
            if payload is None:
                return

            if self._spool is None or self._worker is None:
                self._configure_runtime()
            if self._spool is None:
                self.logger.warning(
                    "Ingress spool is not configured (CHAT_TODO_SPOOL_DIR); event not recorded."
                )
                return

            # File I/O (including fsync) happens off the AstrBot event loop.
            await asyncio.to_thread(self._spool.enqueue, payload)

            if self._worker is not None:
                self._ensure_worker_task()
                self._worker.wake()
            else:
                self.logger.warning(
                    "Ingress delivery is not configured; event stays spooled until delivery is available."
                )
        except asyncio.CancelledError:
            raise
        except Exception as error:
            # Never let a plugin error escape into AstrBot's error-reply path;
            # log only the exception type, never chat text or a token.
            try:
                self.logger.warning(
                    "QQ ingress handler failed safely (%s).", type(error).__name__
                )
            except Exception:
                pass
        finally:
            try:
                event.stop_event()
            except Exception:
                pass

    # ------------------------------------------------------------------
    # AstrBot lifecycle
    # ------------------------------------------------------------------

    async def terminate(self) -> None:
        """Cancel this instance's worker while leaving spooled events on disk."""
        self._terminating = True
        task = self._worker_task
        self._worker_task = None
        if task is None:
            return
        if self._worker is not None:
            self._worker.request_stop()
        task.cancel()
        try:
            await task
        except (asyncio.CancelledError, Exception):
            pass
