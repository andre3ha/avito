import threading
import uuid
from datetime import datetime, timezone

HISTORY_FOR_LLM = 20


def now():
    return datetime.now(timezone.utc).isoformat()


class Message:
    def __init__(self, role, content, sources=None, actions=None):
        self.role = role
        self.content = content
        self.created_at = now()
        self.sources = sources or []
        self.actions = actions or []

    def to_dict(self):
        return {
            "role": self.role,
            "content": self.content,
            "created_at": self.created_at,
            "sources": self.sources,
            "actions": self.actions,
        }


class Conversation:
    def __init__(self, id, user_id):
        self.id = id
        self.user_id = user_id
        self.created_at = now()
        self.messages = []


class ChatStore:
    def __init__(self):
        self.lock = threading.Lock()
        self.conversations = {}
        self.drafts = {}

    # Диалоги

    def get_or_create(self, user_id, conversation_id=None):
        with self.lock:
            conv = self.conversations.get(conversation_id)
            if conv:
                if conv.user_id != user_id:
                    raise PermissionError("чужой диалог")
                return conv
            conv = Conversation(conversation_id or uuid.uuid4().hex, user_id)
            self.conversations[conv.id] = conv
            return conv

    def get(self, conversation_id, user_id):
        conv = self.conversations.get(conversation_id)
        if conv and conv.user_id != user_id:
            raise PermissionError("чужой диалог")
        return conv

    def add_message(self, conversation_id, message):
        with self.lock:
            self.conversations[conversation_id].messages.append(message)

    def history_for_llm(self, conversation_id):
        conv = self.conversations.get(conversation_id)
        if not conv:
            return []
        return [{"role": m.role, "content": m.content} for m in conv.messages[-HISTORY_FOR_LLM:]]

    # Черновики действий

    def save_draft(self, user_id, draft):
        with self.lock:
            self.drafts[draft["action_id"]] = {"user_id": user_id, "draft": draft, "status": "pending", "result": None}

    def get_draft(self, action_id, user_id):
        item = self.drafts.get(action_id)
        if item and item["user_id"] != user_id:
            raise PermissionError("чужой черновик")
        return item

    def close_draft(self, action_id, status, result=None):
        with self.lock:
            if action_id in self.drafts:
                self.drafts[action_id]["status"] = status  # confirmed | cancelled | failed
                self.drafts[action_id]["result"] = result


store = ChatStore()
