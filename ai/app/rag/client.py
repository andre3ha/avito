"""GET /me Go-бэкенда: единственный источник роли и направления пользователя."""
from __future__ import annotations

import requests

from .models import UserProfile


class BackendClient:
    def __init__(self, api_url: str, timeout: int = 10):
        self.base = api_url.rstrip('/')
        if not self.base.endswith('/api/v1'):
            self.base += '/api/v1'
        self.timeout = timeout

    def get_me(self, user_id: str) -> UserProfile:
        if not isinstance(user_id, str) or not user_id.strip():
            raise ValueError('user_id is required')
        response = requests.get(f'{self.base}/me', headers={'X-User-ID': user_id}, timeout=self.timeout)
        response.raise_for_status()
        body = response.json()
        if body['id'] != user_id:
            raise ValueError('Backend identity does not match requested user')
        role = body['role']
        if role not in {'intern', 'mentor', 'lead', 'hr_bp'}:
            raise ValueError(f'Unexpected backend role: {role}')
        return UserProfile(id=body['id'], role=role, track=body.get('track') or 'all',
                           team=body.get('team') or 'all')

    def get_mentor_answers(self, user_id: str) -> list[dict]:
        """Ответы наставников «в базу знаний» — бэкенд сам ограничивает их командой пользователя."""
        response = requests.get(f'{self.base}/kb/mentor-answers', headers={'X-User-ID': user_id},
                                timeout=self.timeout)
        response.raise_for_status()
        return response.json() or []
