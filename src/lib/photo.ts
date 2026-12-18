// 카메라 화면에서 찍은 사진을 대화 화면으로 넘기는 자리와, OCR 로 보내기 전 사진을 다듬는 일을 맡는다.
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

// 사진(base64)은 커서 화면 주소(params)에 싣지 않고 여기에 잠깐 둔다.
let pending: string | null = null;

export function setPendingPhoto(base64: string) {
  pending = base64;
}

// 한 번 꺼내면 비운다. 대화 화면으로 돌아올 때마다 같은 사진을 다시 읽지 않게 하려는 것이다.
export function takePendingPhoto(): string | null {
  const photo = pending;
  pending = null;
  return photo;
}

const MAX_WIDTH = 1600;

// 12/18 staging 기록: 두 줄짜리 종이를 찍었는데 OCR 이 497~10,090자를 돌려줬다. 종이 바깥(책상 · 벽 무늬)까지
// 글자 덩어리로 읽은 것으로 본다(백엔드는 --psm 6 으로 사진 전체를 글 한 덩어리로 읽는다).
// 그래서 보내기 전에 사진을 한 번 다시 그려 정리하고, 카메라 사진은 안내 네모가 있는 가운데만 잘라 보낸다.
// 다시 그리면 사진첩 사진의 회전 표시(EXIF)도 픽셀에 반영된다. 카메라 사진은 expo-camera 가 이미 돌려 둔다.
export async function prepareForOcr(base64: string, options: { centerCrop?: number } = {}): Promise<string> {
  const context = ImageManipulator.manipulate(`data:image/jpeg;base64,${base64}`);
  let image = await context.renderAsync();
  const ratio = options.centerCrop;
  if (ratio && ratio > 0 && ratio < 1) {
    const width = Math.round(image.width * ratio);
    const height = Math.round(image.height * ratio);
    context.crop({
      originX: Math.round((image.width - width) / 2),
      originY: Math.round((image.height - height) / 2),
      width,
      height,
    });
    image = await context.renderAsync();
  }
  if (image.width > MAX_WIDTH) {
    context.resize({ width: MAX_WIDTH });
    image = await context.renderAsync();
  }
  const saved = await image.saveAsync({ base64: true, compress: 0.7, format: SaveFormat.JPEG });
  if (!saved.base64) throw new Error('사진을 다듬지 못했어요. 다시 시도해 주세요.');
  return saved.base64;
}
