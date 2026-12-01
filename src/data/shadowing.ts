export type ShadowingTopic = 'Đời sống hàng ngày' | 'Công việc' | 'Học tập' | 'Vui chơi';

export type ShadowingLevel = 'short' | 'medium';

export interface ShadowingSentence {
  id: string;
  topic: ShadowingTopic;
  level: ShadowingLevel;
  en: string;
  vi: string;
}

export const SHADOWING_TOPICS: ShadowingTopic[] = [
  'Đời sống hàng ngày',
  'Công việc',
  'Học tập',
  'Vui chơi',
];

export const SHADOWING_SENTENCES: ShadowingSentence[] = [
  // Đời sống hàng ngày
  {
    id: 'daily-1',
    topic: 'Đời sống hàng ngày',
    level: 'short',
    en: 'I usually wake up at six thirty.',
    vi: 'Tôi thường thức dậy lúc sáu giờ rưỡi.',
  },
  {
    id: 'daily-2',
    topic: 'Đời sống hàng ngày',
    level: 'short',
    en: 'Could you pass me the salt, please?',
    vi: 'Bạn làm ơn đưa giúp tôi lọ muối được không?',
  },
  {
    id: 'daily-3',
    topic: 'Đời sống hàng ngày',
    level: 'short',
    en: "Let's grab a cup of coffee together.",
    vi: 'Chúng ta cùng đi làm một ly cà phê nhé.',
  },
  {
    id: 'daily-4',
    topic: 'Đời sống hàng ngày',
    level: 'medium',
    en: 'I need to pick up some groceries on my way home today.',
    vi: 'Hôm nay tôi cần ghé mua ít đồ tạp hóa trên đường về nhà.',
  },
  {
    id: 'daily-5',
    topic: 'Đời sống hàng ngày',
    level: 'medium',
    en: "Don't forget to lock the front door before you go to sleep.",
    vi: 'Đừng quên khóa cửa trước khi bạn đi ngủ nhé.',
  },
  {
    id: 'daily-6',
    topic: 'Đời sống hàng ngày',
    level: 'medium',
    en: 'The weather feels much cooler in the evening after a long sunny day.',
    vi: 'Thời tiết buổi tối mát mẻ hơn hẳn sau một ngày nắng dài.',
  },

  // Công việc
  {
    id: 'work-1',
    topic: 'Công việc',
    level: 'short',
    en: "Let's schedule a quick meeting this afternoon.",
    vi: 'Hãy lên lịch một cuộc họp nhanh vào chiều nay nhé.',
  },
  {
    id: 'work-2',
    topic: 'Công việc',
    level: 'short',
    en: 'I will send you the report shortly.',
    vi: 'Tôi sẽ gửi báo cáo cho bạn ngay bây giờ.',
  },
  {
    id: 'work-3',
    topic: 'Công việc',
    level: 'short',
    en: 'Thank you for your help with this project.',
    vi: 'Cảm ơn bạn đã hỗ trợ dự án này.',
  },
  {
    id: 'work-4',
    topic: 'Công việc',
    level: 'medium',
    en: 'Could you please review the updated slides before our client call starts?',
    vi: 'Bạn vui lòng xem lại các trang trình chiếu mới trước khi cuộc gọi với khách hàng bắt đầu nhé?',
  },
  {
    id: 'work-5',
    topic: 'Công việc',
    level: 'medium',
    en: 'We need to finish the main tasks before the Friday afternoon deadline.',
    vi: 'Chúng ta cần hoàn thành các đầu việc chính trước hạn chót chiều thứ Sáu.',
  },
  {
    id: 'work-6',
    topic: 'Công việc',
    level: 'medium',
    en: 'Please let me know if anything in the email needs further clarification.',
    vi: 'Vui lòng cho tôi biết nếu có điểm nào trong email cần làm rõ thêm.',
  },

  // Học tập
  {
    id: 'study-1',
    topic: 'Học tập',
    level: 'short',
    en: 'Practice speaking out loud for ten minutes.',
    vi: 'Hãy luyện nói thành tiếng trong mười phút.',
  },
  {
    id: 'study-2',
    topic: 'Học tập',
    level: 'short',
    en: 'How do you pronounce this new word?',
    vi: 'Bạn phát âm từ mới này như thế nào?',
  },
  {
    id: 'study-3',
    topic: 'Học tập',
    level: 'short',
    en: 'Taking short notes helps me remember longer.',
    vi: 'Ghi chú ngắn gọn giúp tôi nhớ lâu hơn.',
  },
  {
    id: 'study-4',
    topic: 'Học tập',
    level: 'medium',
    en: 'Reading a few pages every night can steadily improve your English vocabulary.',
    vi: 'Đọc vài trang sách mỗi tối có thể cải thiện vốn từ vựng tiếng Anh của bạn đều đặn.',
  },
  {
    id: 'study-5',
    topic: 'Học tập',
    level: 'medium',
    en: 'Listening to native speakers slowly helps you catch natural stress and rhythm.',
    vi: 'Nghe người bản xứ nói chậm giúp bạn bắt được trọng âm và nhịp điệu tự nhiên.',
  },
  {
    id: 'study-6',
    topic: 'Học tập',
    level: 'medium',
    en: 'Reviewing old flashcards right before bed makes the memories stick much better.',
    vi: 'Ôn lại thẻ ghi nhớ cũ ngay trước khi ngủ giúp kiến thức đọng lại tốt hơn nhiều.',
  },

  // Vui chơi
  {
    id: 'fun-1',
    topic: 'Vui chơi',
    level: 'short',
    en: 'Do you want to watch a movie tonight?',
    vi: 'Tối nay bạn có muốn xem một bộ phim không?',
  },
  {
    id: 'fun-2',
    topic: 'Vui chơi',
    level: 'short',
    en: 'That live concert last weekend was amazing!',
    vi: 'Buổi hòa nhạc trực tiếp cuối tuần trước thật tuyệt vời!',
  },
  {
    id: 'fun-3',
    topic: 'Vui chơi',
    level: 'short',
    en: 'We are planning a beach trip this Sunday.',
    vi: 'Chúng tôi đang lên kế hoạch đi biển vào Chủ Nhật này.',
  },
  {
    id: 'fun-4',
    topic: 'Vui chơi',
    level: 'medium',
    en: 'Playing board games with close friends is my favorite way to unwind.',
    vi: 'Chơi cờ bàn cùng bạn thân là cách thư giãn yêu thích nhất của tôi.',
  },
  {
    id: 'fun-5',
    topic: 'Vui chơi',
    level: 'medium',
    en: 'We walked along the river and took plenty of photos at sunset.',
    vi: 'Chúng tôi đi dạo dọc bờ sông và chụp rất nhiều ảnh lúc hoàng hôn.',
  },
  {
    id: 'fun-6',
    topic: 'Vui chơi',
    level: 'medium',
    en: 'Trying new street food while traveling always makes the whole trip unforgettable.',
    vi: 'Thử các món ăn đường phố mới khi du lịch luôn khiến cả chuyến đi khó quên.',
  },
];

export {
  SHADOWING_CATEGORIES,
  SHADOWING_CATEGORY_VI_MAP,
  SHADOWING_SCRIPT_LEVELS,
  SHADOWING_SCRIPTS,
  getShadowingLibraryStats,
  type ShadowingAccent,
  type ShadowingAudioAssets,
  type ShadowingCategory,
  type ShadowingKeyVocab,
  type ShadowingLibraryStats,
  type ShadowingScript,
  type ShadowingScriptLevel,
  type ShadowingSegment,
} from './shadowing/index';

