// 대화 화면. 캐릭터가 없으면 캐릭터 화면으로 보낸다(백엔드도 캐릭터가 있어야 대화 기록을 돌려준다).
import * as ImagePicker from 'expo-image-picker';
import { Link, Redirect, Stack, router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ErrorView, Loading } from '@/components/StatusView';
import { api, ocrPhoto, streamChat, type Character, type Message } from '@/lib/api';
import { prepareForOcr, takePendingPhoto } from '@/lib/photo';
import { useSession } from '@/lib/session';

// 웹 화면(static/index.html)과 같은 안내 문장. 읽은 글 앞에 붙여 입력창에 넣고, 사용자가 확인 · 수정한 뒤 보낸다.
const OCR_PROMPT = '사진에서 읽은 글이야. 여기 있는 일정 중에 알려 줘야 할 게 있으면 약속으로 저장해 줘.';

export default function ChatScreen() {
  const session = useSession();
  if (session.status === 'loading') return <Loading />;
  if (session.status === 'error') return <ErrorView message={session.message} retry={session.retry} />;
  if (!session.me.has_character) return <Redirect href="/character" />;
  return <Chat ocrEnabled={session.config.ocr_enabled === true} />;
}

function Chat({ ocrEnabled }: { ocrEnabled: boolean }) {
  const [character, setCharacter] = useState<Character | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);

  useEffect(() => {
    (async () => {
      try {
        const [c, history] = await Promise.all([
          api<{ character: Character }>('/api/character'),
          api<Message[]>('/api/messages'),
        ]);
        setCharacter(c.character);
        setMessages(history.map(({ id, role, content }) => ({ id, role, content })));
      } catch (e) {
        setError(String((e as Error).message ?? e));
      }
    })();
  }, []);

  // 마지막 메시지(답을 받는 중인 메시지)의 글자를 이어 붙인다
  const appendToLast = (text: string) =>
    setMessages((prev) => {
      const next = prev.slice();
      const last = next[next.length - 1];
      next[next.length - 1] = { ...last, content: last.content + text };
      return next;
    });

  // 답 말풍선 아래에 붙일 메모. 보낼 때 빈 답 말풍선을 먼저 만들어 두므로 reminder(답보다 먼저)와 memory(답 뒤)가 같은 말풍선에 붙는다
  const addNotesToLast = (notes: string[]) =>
    setMessages((prev) => {
      if (notes.length === 0) return prev;
      const next = prev.slice();
      const last = next[next.length - 1];
      next[next.length - 1] = { ...last, notes: [...(last.notes ?? []), ...notes] };
      return next;
    });

  // 사진(base64)을 백엔드 OCR 로 읽어 안내 문장과 함께 입력창에 넣는다. 잘못 읽은 날짜가 그대로 약속이 되지 않게 바로 보내지 않는다.
  const readPhoto = useCallback(async (base64: string) => {
    setReading(true);
    setError(null);
    try {
      const text = await ocrPhoto(base64);
      if (!text) {
        setError('사진에서 글자를 찾지 못했어요. 밝은 곳에서 글자가 화면을 채우게 다시 찍어 주세요.');
        return;
      }
      setInput(`${OCR_PROMPT}\n${text}`);
    } catch (e) {
      setError(String((e as Error).message ?? e));
    } finally {
      setReading(false);
    }
  }, []);

  // 카메라 화면에서 찍고 돌아오면 넘겨받은 사진을 읽는다
  useFocusEffect(
    useCallback(() => {
      const photo = takePendingPhoto();
      if (photo) readPhoto(photo);
    }, [readPhoto]),
  );

  const pickFromLibrary = async () => {
    try {
      // 5MB 제한 때문에 화질을 낮추고, 파일 주소 대신 base64 로 받는다
      const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.5, base64: true });
      if (result.canceled) return;
      const base64 = result.assets[0]?.base64;
      if (!base64) {
        setError('사진을 읽지 못했어요. 다른 사진을 골라 주세요.');
        return;
      }
      await readPhoto(await prepareForOcr(base64));
    } catch (e) {
      setError(String((e as Error).message ?? e));
    }
  };

  const choosePhoto = () =>
    Alert.alert('사진으로 약속 만들기', '일정표 사진을 어디서 가져올까요?', [
      { text: '사진첩에서 고르기', onPress: pickFromLibrary },
      { text: '카메라로 찍기', onPress: () => router.push('/camera') },
      { text: '취소', style: 'cancel' },
    ]);

  const send = async () => {
    const text = input.trim();
    if (!text || busy) return;
    setInput('');
    setBusy(true);
    setError(null);
    setMessages((prev) => [...prev, { role: 'user', content: text }, { role: 'assistant', content: '' }]);
    try {
      await streamChat(text, (event) => {
        if (event.type === 'delta') appendToLast(String(event.text));
        if (event.type === 'error') setError(String(event.message));
        if (event.type === 'reminder' && event.summary) addNotesToLast([`⏰ ${String(event.summary)}`]);
        if (event.type === 'memory' && Array.isArray(event.added)) {
          addNotesToLast((event.added as unknown[]).map((text) => `🧠 기억했어요: ${String(text)}`));
        }
      });
    } catch (e) {
      setError(String((e as Error).message ?? e));
    } finally {
      setBusy(false);
    }
  };

  return (
    // 헤더를 화면 안에 직접 그린다. iOS 26부터 기본 헤더가 화면 위에 겹쳐 배치되어 대화 목록 윗부분을 가리기 때문이다.
    <SafeAreaView style={styles.frame} edges={['top', 'bottom']}>
      <Stack.Screen options={{ headerShown: false, title: character ? `${character.avatar} ${character.name}` : '하루친구' }} />
      <View style={styles.header}>
        <View style={styles.headerSide} />
        <Text style={styles.headerTitle} numberOfLines={1}>
          {character ? `${character.avatar} ${character.name}` : '하루친구'}
        </Text>
        <View style={[styles.headerSide, styles.headerRight]}>
          <Link href="/character" style={styles.headerLink}>
            캐릭터
          </Link>
        </View>
      </View>
      <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          ref={scroll}
          contentContainerStyle={styles.list}
          onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: true })}
        >
          {messages.length === 0 ? <Text style={styles.empty}>첫 메시지를 보내 보세요.</Text> : null}
          {messages.map((m, i) => (
            <View key={m.id ?? `local-${i}`} style={m.role === 'user' ? styles.rowMine : styles.rowTheirs}>
              <View style={[styles.bubble, m.role === 'user' ? styles.mine : styles.theirs]}>
                <Text style={m.role === 'user' ? styles.mineText : styles.theirsText}>{m.content || '…'}</Text>
              </View>
              {m.notes?.map((note, j) => (
                <Text key={j} style={styles.note}>
                  {note}
                </Text>
              ))}
            </View>
          ))}
          {error ? <Text style={styles.error}>{error}</Text> : null}
        </ScrollView>
        {reading ? <Text style={styles.reading}>사진 속 글자를 읽는 중이에요…</Text> : null}
        <View style={styles.inputRow}>
          {ocrEnabled ? (
            <Pressable
              style={[styles.photo, (busy || reading) && styles.sendOff]}
              onPress={choosePhoto}
              disabled={busy || reading}
              accessibilityLabel="사진으로 약속 만들기"
            >
              <Text style={styles.photoText}>📷</Text>
            </Pressable>
          ) : null}
          <TextInput
            style={styles.input}
            multiline
            value={input}
            onChangeText={setInput}
            placeholder="메시지 보내기"
            editable={!busy && !reading}
          />
          <Pressable style={[styles.send, (busy || !input.trim()) && styles.sendOff]} onPress={send} disabled={busy}>
            <Text style={styles.sendText}>{busy ? '…' : '보내기'}</Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  frame: { flex: 1, backgroundColor: '#fff' },
  screen: { flex: 1, backgroundColor: '#FAFAFB' },
  header: { flexDirection: 'row', alignItems: 'center', height: 48, paddingHorizontal: 8, borderBottomWidth: 1, borderColor: '#E6E8EC', backgroundColor: '#fff' },
  headerSide: { width: 72 },
  headerRight: { alignItems: 'flex-end' },
  headerTitle: { flex: 1, textAlign: 'center', fontSize: 17, fontWeight: '600', color: '#1F2430' },
  list: { padding: 16, gap: 8 },
  empty: { textAlign: 'center', color: '#5B6270', marginTop: 24 },
  rowMine: { alignSelf: 'flex-end', alignItems: 'flex-end', maxWidth: '82%', gap: 3 },
  rowTheirs: { alignSelf: 'flex-start', alignItems: 'flex-start', maxWidth: '82%', gap: 3 },
  bubble: { paddingHorizontal: 12, paddingVertical: 9, borderRadius: 14 },
  mine: { backgroundColor: '#F7585C' },
  theirs: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#E6E8EC' },
  note: { color: '#8A909C', fontSize: 12, paddingHorizontal: 4 },
  mineText: { color: '#fff', fontSize: 15 },
  theirsText: { color: '#1F2430', fontSize: 15 },
  error: { color: '#D93D42', fontSize: 13, marginTop: 8 },
  inputRow: { flexDirection: 'row', gap: 8, padding: 10, borderTopWidth: 1, borderColor: '#E6E8EC', backgroundColor: '#fff' },
  input: { flex: 1, maxHeight: 120, borderWidth: 1, borderColor: '#E6E8EC', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, fontSize: 15 },
  send: { backgroundColor: '#F7585C', borderRadius: 10, paddingHorizontal: 14, justifyContent: 'center' },
  sendOff: { opacity: 0.5 },
  photo: { borderWidth: 1, borderColor: '#E6E8EC', borderRadius: 10, paddingHorizontal: 10, justifyContent: 'center' },
  photoText: { fontSize: 20 },
  reading: { color: '#5B6270', fontSize: 13, paddingHorizontal: 14, paddingVertical: 6, backgroundColor: '#fff' },
  sendText: { color: '#fff', fontWeight: '700' },
  headerLink: { color: '#D93D42', fontWeight: '700', fontSize: 15, paddingHorizontal: 8 },
});
