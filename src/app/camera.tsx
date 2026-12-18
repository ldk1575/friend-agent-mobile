// 카메라 화면. 종이 일정표를 앱 안에서 바로 찍어 대화 화면으로 넘긴다(글자 읽기는 대화 화면에서 백엔드 /api/ocr 로).
import { CameraView, useCameraPermissions } from 'expo-camera';
import { Stack, router } from 'expo-router';
import { useRef, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Loading } from '@/components/StatusView';
import { prepareForOcr, setPendingPhoto } from '@/lib/photo';

export default function CameraScreen() {
  const [permission, requestPermission] = useCameraPermissions();
  const camera = useRef<CameraView>(null);
  const [taking, setTaking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!permission) return <Loading />;

  // 권한이 없을 때: 앱이 멈추지 않고 이유와 켜는 방법을 보여 준다.
  // 한 번 거부해 더는 물을 수 없으면(canAskAgain=false) 폰 설정으로 보낸다.
  if (!permission.granted) {
    return (
      <SafeAreaView style={styles.permission} edges={['top', 'bottom']}>
        <Stack.Screen options={{ headerShown: false }} />
        <Text style={styles.permissionTitle}>카메라 권한이 필요해요</Text>
        <Text style={styles.permissionBody}>
          일정표를 찍어 글자를 읽으려면 카메라를 써야 해요.{'\n'}
          {permission.canAskAgain
            ? '아래 버튼을 눌러 카메라 사용을 허용해 주세요.'
            : '폰 설정 > 애플리케이션 > Expo Go(앱) > 권한에서 카메라를 허용으로 바꿔 주세요.'}
        </Text>
        {permission.canAskAgain ? (
          <Pressable style={styles.primary} onPress={requestPermission}>
            <Text style={styles.primaryText}>카메라 허용하기</Text>
          </Pressable>
        ) : (
          <Pressable style={styles.primary} onPress={() => Linking.openSettings()}>
            <Text style={styles.primaryText}>설정 열기</Text>
          </Pressable>
        )}
        <Pressable style={styles.secondary} onPress={() => router.back()}>
          <Text style={styles.secondaryText}>대화로 돌아가기</Text>
        </Pressable>
      </SafeAreaView>
    );
  }

  const take = async () => {
    if (!camera.current || taking) return;
    setTaking(true);
    setError(null);
    try {
      // 백엔드가 한 장에 5MB 까지만 받으므로 화질을 낮춰 찍고, 파일 주소 대신 base64 로 받는다.
      const photo = await camera.current.takePictureAsync({ quality: 0.5, base64: true });
      if (!photo?.base64) throw new Error('사진을 받지 못했어요. 다시 찍어 주세요.');
      // 화면의 안내 네모는 사진 가운데 대략 절반 크기에 해당한다(미리보기가 사진 양옆을 잘라 보여 주므로). 여유를 둬 가운데 60% 만 남긴다.
      setPendingPhoto(await prepareForOcr(photo.base64, { centerCrop: 0.6 }));
      router.back();
    } catch (e) {
      setError(String((e as Error).message ?? e));
      setTaking(false);
    }
  };

  return (
    <View style={styles.frame}>
      <Stack.Screen options={{ headerShown: false }} />
      <CameraView ref={camera} style={StyleSheet.absoluteFill} facing="back" />
      <SafeAreaView style={styles.overlay} edges={['top', 'bottom']}>
        <View style={styles.topBar}>
          <Pressable onPress={() => router.back()} hitSlop={12}>
            <Text style={styles.close}>닫기</Text>
          </Pressable>
        </View>
        <View style={styles.guideBox} />
        <View style={styles.bottom}>
          <Text style={styles.guide}>글자가 네모 안에 꽉 차게, 밝은 곳에서 똑바로 찍어 주세요.</Text>
          {error ? <Text style={styles.error}>{error}</Text> : null}
          <Pressable style={[styles.shutter, taking && styles.shutterOff]} onPress={take} disabled={taking}>
            <View style={styles.shutterInner} />
          </Pressable>
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { flex: 1, backgroundColor: '#000' },
  overlay: { flex: 1, justifyContent: 'space-between' },
  topBar: { flexDirection: 'row', justifyContent: 'flex-end', padding: 16 },
  close: { color: '#fff', fontSize: 17, fontWeight: '700' },
  guideBox: { alignSelf: 'center', width: '86%', aspectRatio: 3 / 4, borderWidth: 2, borderColor: 'rgba(255,255,255,0.85)', borderRadius: 12 },
  bottom: { alignItems: 'center', gap: 12, paddingBottom: 24, paddingHorizontal: 24 },
  guide: { color: '#fff', fontSize: 14, textAlign: 'center', backgroundColor: 'rgba(0,0,0,0.45)', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8 },
  error: { color: '#FFB4B6', fontSize: 13, textAlign: 'center' },
  shutter: { width: 72, height: 72, borderRadius: 36, borderWidth: 4, borderColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  shutterOff: { opacity: 0.5 },
  shutterInner: { width: 56, height: 56, borderRadius: 28, backgroundColor: '#fff' },
  permission: { flex: 1, backgroundColor: '#fff', padding: 24, justifyContent: 'center', gap: 14 },
  permissionTitle: { fontSize: 20, fontWeight: '700', color: '#1F2430' },
  permissionBody: { fontSize: 15, lineHeight: 22, color: '#5B6270' },
  primary: { backgroundColor: '#F7585C', borderRadius: 10, paddingVertical: 13, alignItems: 'center' },
  primaryText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  secondary: { paddingVertical: 10, alignItems: 'center' },
  secondaryText: { color: '#5B6270', fontSize: 15 },
});
