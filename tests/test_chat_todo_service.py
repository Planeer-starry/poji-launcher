import unittest
from pathlib import Path
from unittest.mock import patch

from chat_todo_service import ChatTodoService


class ChatTodoProbeTests(unittest.TestCase):
    def test_connect_timeout_leaves_port_available_for_startup(self):
        service = ChatTodoService(Path("."))
        with patch("chat_todo_service.http.client.HTTPConnection") as connection:
            connection.return_value.connect.side_effect = TimeoutError
            self.assertIsNone(service._probe("http://127.0.0.1:8765"))

    def test_response_timeout_does_not_start_over_existing_listener(self):
        service = ChatTodoService(Path("."))
        with patch("chat_todo_service.http.client.HTTPConnection") as connection:
            connection.return_value.getresponse.side_effect = TimeoutError
            self.assertEqual(service._probe("http://127.0.0.1:8765")["state"], "blocked")
