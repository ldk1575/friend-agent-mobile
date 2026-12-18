// 백엔드(friend-agent-template)와 주고받는 코드. 백엔드 주소는 EXPO_PUBLIC_API_URL 에서 읽는다.
import { fetch as streamingFetch } from 'expo/fetch';
import { File, Paths } from 'expo-file-system';

export const API_URL = (process.env.EXPO_PUBLIC_API_URL ?? '').replace(/\/+$/, '');

let token: string | null = null;

// 로그인하면 Supabase 토큰을 넣어 둔다. 백엔드가 AUTH=none 이면 토큰 없이 부른다.
export function setToken(value: string | null) {
  token = value;
}

function headers(): Record<string, string> {
  const h: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}

function requireUrl() {
  if (!API_URL) {
    throw new Error('백엔드 주소가 비어 있습니다. .env 의 EXPO_PUBLIC_API_URL 을 확인하세요.');
  }
}

export async function api<T>(path: string, options: { method?: string; body?: unknown } = {}): Promise<T> {
  requireUrl();
  const response = await fetch(API_URL + path, {
    method: options.method ?? 'GET',
    headers: headers(),
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  if (!response.ok) {
    throw new Error(`${path} 요청 실패: ${response.status} ${await response.text()}`);
  }
  return (await response.json()) as T;
}

// /api/chat 은 한 줄에 이벤트 하나(JSON)씩 흘려보낸다. 답 글자는 delta, 끝나면 done, 실패하면 error.
// 약속을 저장 · 취소했으면 reminder 가 답 글자보다 먼저, 기억 정리 결과 memory 는 답 글자가 다 온 뒤에 온다.
export type ChatEvent =
  | { type: 'delta'; text: string }
  | { type: 'done'; message_id: number }
  | { type: 'error'; message: string }
  | { type: 'reminder'; action: string; summary: string }
  | { type: 'memory'; added: string[] }
  | { type: string; [key: string]: unknown };

export async function streamChat(message: string, onEvent: (event: ChatEvent) => void) {
  requireUrl();
  // 앱에서 응답을 조금씩 읽으려면 expo/fetch 를 쓴다. React Native 기본 fetch 는 스트리밍을 읽지 못한다.
  const response = await streamingFetch(API_URL + '/api/chat', {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ message }),
  });
  if (!response.ok || !response.body) {
    throw new Error(`/api/chat 요청 실패: ${response.status} ${await response.text()}`);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newline = buffer.indexOf('\n');
    while (newline >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line) onEvent(JSON.parse(line) as ChatEvent);
      newline = buffer.indexOf('\n');
    }
  }
  if (buffer.trim()) onEvent(JSON.parse(buffer) as ChatEvent);
}

// /api/ocr 은 사진 파일을 multipart 폼의 photo 필드로 받아 {"text": "읽은 글"} 을 돌려준다.
// Android Expo Go 는 카메라 · 사진첩이 준 파일 주소를 그대로 열지 못할 때가 있어(Missing 'READ' permission),
// 사진을 base64 로 받아 앱 캐시 폴더에 파일로 쓴 뒤 그 파일을 보낸다.
// SDK 58 의 fetch 는 { uri, name, type } 객체를 폼에 담지 못하므로(Unsupported FormDataPart) expo-file-system 의 File 로 담는다.
// Content-Type 은 넣지 않는다. 경계 문자열이 든 multipart Content-Type 은 fetch 가 만든다.
export async function ocrPhoto(base64: string): Promise<string> {
  requireUrl();
  const file = new File(Paths.cache, `ocr-${Date.now()}.jpg`);
  try {
    file.create({ overwrite: true });
    await file.write(base64, { encoding: 'base64' });
    const form = new FormData();
    form.append('photo', file);
    const response = await streamingFetch(API_URL + '/api/ocr', {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: form,
    });
    if (!response.ok) {
      throw new Error(`/api/ocr 요청 실패: ${response.status} ${await response.text()}`);
    }
    const data = (await response.json()) as { text?: string };
    return (data.text ?? '').trim();
  } finally {
    if (file.exists) file.delete();
  }
}

// 백엔드 응답 모양
export type Config = {
  env: string;
  auth: 'none' | 'supabase';
  storage: string;
  ocr_enabled?: boolean;
  supabase_url: string;
  supabase_publishable_key: string;
  options: Record<string, string[]>;
};

export type Me = { id: string; anonymous: boolean; email: string | null; has_character: boolean };

export type Character = {
  name: string;
  gender: string;
  age_group: string;
  job: string;
  relationship: string;
  traits: string[];
  speech: string;
  emoji: string;
  interests: string[];
  avoid: string[];
  memo: string;
  avatar: string;
};

// notes 는 그 턴의 스트리밍 이벤트(memory · reminder)로만 채운다. /api/messages 의 지난 대화에는 없다.
export type Message = { id?: number; role: 'user' | 'assistant'; content: string; notes?: string[] };
