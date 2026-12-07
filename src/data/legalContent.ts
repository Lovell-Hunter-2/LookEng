export type LegalLanguage = 'vi' | 'en';

export interface LegalSection {
  id: string;
  heading: string;
  paragraphs: string[];
  bullets?: string[];
}

export interface LegalDocument {
  title: string;
  subtitle: string;
  effectiveDate: string;
  lastUpdated: string;
  appName: string;
  contactEmail: string;
  summaryPoints: string[];
  sections: LegalSection[];
}

export const LEGAL_METADATA = {
  appName: 'LookEng (LookEng Up)',
  effectiveDateVi: '07/12/2026',
  effectiveDateEn: 'December 7, 2026',
  contactEmail: 'taikhoanphubg4@gmail.com',
  supportEmails: ['taikhoanphubg4@gmail.com', 'ngominhthuanbg1612007@gmail.com'],
} as const;

export const PRIVACY_POLICY_CONTENT: Record<LegalLanguage, LegalDocument> = {
  vi: {
    title: 'Chính sách bảo mật',
    subtitle: 'Cách LookEng Up thu thập, sử dụng, lưu trữ và bảo vệ dữ liệu học tập của bạn.',
    effectiveDate: LEGAL_METADATA.effectiveDateVi,
    lastUpdated: LEGAL_METADATA.effectiveDateVi,
    appName: LEGAL_METADATA.appName,
    contactEmail: LEGAL_METADATA.contactEmail,
    summaryPoints: [
      'Dùng được ở Chế độ Khách hoàn toàn trên thiết bị mà không cần đăng nhập.',
      'Đăng nhập Google chỉ lấy tên, email và ảnh đại diện để định danh và đồng bộ tiến độ.',
      'Không lưu từ khóa tra cứu hay nội dung tìm kiếm của bạn vào hệ thống thống kê quản trị.',
      'Bạn có thể xuất file JSON hoặc xóa vĩnh viễn tài khoản bất kỳ lúc nào trong Cài đặt.',
    ],
    sections: [
      {
        id: 'overview',
        heading: '1. Phạm vi áp dụng',
        paragraphs: [
          'Chính sách bảo mật này áp dụng cho ứng dụng web và Progressive Web App (PWA) LookEng / LookEng Up ("LookEng", "chúng tôi"). Chính sách giải thích rõ dữ liệu nào được lưu trên thiết bị của bạn, dữ liệu nào được đồng bộ lên đám mây khi bạn đăng nhập Google, và cách bạn toàn quyền kiểm soát dữ liệu đó.',
        ],
      },
      {
        id: 'data-collected',
        heading: '2. Dữ liệu chúng tôi xử lý và lưu trữ',
        paragraphs: [
          'LookEng được thiết kế theo kiến trúc ưu tiên lưu trữ cục bộ (Local-first). Tùy theo chế độ sử dụng của bạn, dữ liệu được xử lý như sau:',
        ],
        bullets: [
          'Chế độ Khách (không đăng nhập): Toàn bộ từ vựng đã lưu, tiến độ ôn tập SM-2, danh sách từ, lịch sử tra cứu, cài đặt giao diện và gói từ điển offline chỉ được lưu trong IndexedDB ngay trên trình duyệt của thiết bị bạn dùng.',
          'Thông tin tài khoản Google (khi bạn chọn đăng nhập): Chúng tôi sử dụng Firebase Authentication để xác thực qua Google Sign-In và chỉ truy cập các thông tin hồ sơ cơ bản gồm họ tên hiển thị, địa chỉ email, ảnh đại diện và mã định danh người dùng (UID).',
          'Dữ liệu học tập đồng bộ đám mây: Khi đã đăng nhập, kho từ vựng cá nhân, mục yêu thích, lịch sử tra cứu cá nhân, tiến độ bài học, chuỗi ngày học tập (learning streak) và tùy chọn cài đặt của bạn được đồng bộ vào vùng dữ liệu riêng biệt của tài khoản trên Google Cloud Firestore.',
          'Dữ liệu phiên kỹ thuật ẩn danh nội dung (tối đa 7 ngày): Để duy trì trạng thái kết nối, đo lường số lượng người dùng hoạt động tổng hợp (DAU/WAU/MAU) và ghi nhận lỗi đồng bộ kỹ thuật, hệ thống ghi nhận mã UID, ngày hoạt động, loại nền tảng (web/pwa/mobile) và thời lượng phiên.',
        ],
      },
      {
        id: 'not-collected',
        heading: '3. Dữ liệu chúng tôi KHÔNG thu thập và cam kết không bán dữ liệu',
        paragraphs: [
          'LookEng cam kết tôn trọng quyền riêng tư học tập của người dùng:',
        ],
        bullets: [
          'Không đưa nội dung từ khóa tra cứu từ điển, đoạn văn dịch hoặc nội dung câu hỏi cá nhân vào nhật ký thống kê của quản trị viên.',
          'Không sử dụng dữ liệu cá nhân hay dữ liệu người dùng Google cho quảng cáo hướng đối tượng.',
          'Không bán, cho thuê hoặc trao đổi dữ liệu người dùng cho bên môi giới dữ liệu hay bên thứ ba thương mại.',
        ],
      },
      {
        id: 'google-api-policy',
        heading: '4. Tuân thủ Chính sách Dữ liệu Người dùng của Dịch vụ Google API',
        paragraphs: [
          'Việc LookEng sử dụng và chuyển giao cho bất kỳ ứng dụng nào khác thông tin nhận được từ Google API tuân thủ Chính sách Dữ liệu Người dùng của Dịch vụ Google API (Google API Services User Data Policy), bao gồm các yêu cầu về Giới hạn Sử dụng (Limited Use requirements).',
          'Thông tin hồ sơ Google của bạn chỉ được dùng để đăng nhập vào tài khoản LookEng của chính bạn, hiển thị tên/ảnh đại diện trên giao diện và bảo vệ quyền sở hữu đối với dữ liệu học tập đồng bộ.',
        ],
      },
      {
        id: 'retention-third-party',
        heading: '5. Lưu trữ, thời hạn lưu giữ và nhà cung cấp dịch vụ bên thứ ba',
        paragraphs: [
          'Chúng tôi chỉ giữ dữ liệu trong thời gian cần thiết để cung cấp tính năng học tập cho bạn:',
        ],
        bullets: [
          'Hạ tầng xác thực và đồng bộ: Google Firebase (Firebase Authentication, Cloud Firestore, Firebase Realtime Database).',
          'Chính sách lưu giữ 7 ngày: Nhật ký phiên hoạt động chi tiết (activitySessions) và nhật ký lỗi đồng bộ (syncErrors) có thời hạn tối đa 7 ngày trước khi bị xóa.',
          'Tra cứu trực tuyến và tính năng AI tùy chọn: Khi bạn chủ động tra từ chưa có trong gói offline hoặc bấm nút dùng AI/Dịch văn bản trực tuyến, văn bản bạn nhập trong yêu cầu đó được gửi tới API tra cứu/dịch hoặc nhà cung cấp AI (như Google Gemini, Groq, OpenRouter, Free Dictionary API, Tra Câu, MyMemory) để trả về kết quả ngay cho bạn.',
        ],
      },
      {
        id: 'user-rights',
        heading: '6. Quyền của bạn: Xuất dữ liệu, Đăng xuất và Xóa tài khoản',
        paragraphs: [
          'Bạn luôn nắm toàn quyền kiểm soát dữ liệu của mình ngay trong mục Cài đặt của LookEng:',
        ],
        bullets: [
          'Xuất & nhập dữ liệu JSON: Tải xuống toàn bộ dữ liệu học tập cá nhân bất kỳ lúc nào ở định dạng JSON chuẩn.',
          'Đăng xuất an toàn: Khi đăng xuất, LookEng ngắt kết nối đồng bộ đám mây và giữ nguyên dữ liệu học tập trên thiết bị để bạn tiếp tục học ngoại tuyến.',
          'Xóa tài khoản vĩnh viễn: Bạn có thể xóa toàn bộ dữ liệu đám mây và liên kết tài khoản Google khỏi LookEng ngay tại Cài đặt -> Tài khoản & đồng bộ đám mây -> Xóa tài khoản (kèm tùy chọn giữ lại hoặc xóa luôn dữ liệu cục bộ trên máy).',
        ],
      },
      {
        id: 'contact',
        heading: '7. Thông tin liên hệ và cập nhật chính sách',
        paragraphs: [
          `Nếu bạn có câu hỏi về quyền riêng tư hoặc muốn yêu cầu hỗ trợ xóa dữ liệu, vui lòng liên hệ qua email: ${LEGAL_METADATA.contactEmail} hoặc gửi phản hồi qua mục Góp ý trong ứng dụng.`,
          'Khi có thay đổi đáng kể đối với chính sách này, chúng tôi sẽ cập nhật ngày hiệu lực ở đầu trang.',
        ],
      },
    ],
  },
  en: {
    title: 'Privacy Policy',
    subtitle: 'How LookEng Up collects, uses, stores, and protects your learning data.',
    effectiveDate: LEGAL_METADATA.effectiveDateEn,
    lastUpdated: LEGAL_METADATA.effectiveDateEn,
    appName: LEGAL_METADATA.appName,
    contactEmail: LEGAL_METADATA.contactEmail,
    summaryPoints: [
      'Works offline-first in Guest Mode on your device without requiring an account.',
      'Google Sign-In only accesses basic profile fields (name, email, avatar) for authentication and cloud sync.',
      'We never log your searched dictionary terms or translated sentences into admin analytics.',
      'You can export your data as JSON or permanently delete your cloud account at any time in Settings.',
    ],
    sections: [
      {
        id: 'overview',
        heading: '1. Scope',
        paragraphs: [
          'This Privacy Policy applies to the LookEng / LookEng Up web application and Progressive Web App ("LookEng", "we", "us"). It explains what data remains locally on your device, what data is synchronized to the cloud when you sign in with Google, and how you control your information.',
        ],
      },
      {
        id: 'data-collected',
        heading: '2. Information We Process and Store',
        paragraphs: [
          'LookEng follows a Local-first architecture. Depending on how you use the app, data is handled as follows:',
        ],
        bullets: [
          'Guest Mode (Not Signed In): Saved vocabulary, SM-2 review progress, custom word lists, personal lookup history, UI preferences, and downloaded offline dictionary packs stay strictly inside your browser IndexedDB storage on your device.',
          'Google Account Information (Optional Sign-In): When you choose to sign in with Google via Firebase Authentication, we access only your basic profile information: display name, email address, profile photo URL, and unique user ID (UID).',
          'Synced Learning Data: While signed in, your saved vocabulary, favorites, personal learning history, module progress, daily activity counts, and preferences are synced to your isolated user space in Google Cloud Firestore.',
          'Content-Free Technical Telemetry (Max 7-Day Retention): To maintain connection status, aggregate active-user counts (DAU/WAU/MAU), and diagnose sync errors, we record anonymous-of-content session metadata (UID, date, platform type, and session duration).',
        ],
      },
      {
        id: 'not-collected',
        heading: '3. What We Do NOT Collect or Sell',
        paragraphs: [
          'We design LookEng to protect your learning privacy:',
        ],
        bullets: [
          'We do NOT record or expose your searched dictionary words, sentences, or translation inputs to administrators.',
          'We do NOT use Google user data or learning records for targeted advertising.',
          'We do NOT sell, rent, or trade your personal data to data brokers or third parties.',
        ],
      },
      {
        id: 'google-api-policy',
        heading: '4. Google API Services User Data Policy Compliance',
        paragraphs: [
          "LookEng's use and transfer to any other app of information received from Google APIs will adhere to the Google API Services User Data Policy, including the Limited Use requirements.",
          'Your Google profile data is used solely to authenticate your LookEng account, display your identity inside the app, and authorize access to your own synced learning records.',
        ],
      },
      {
        id: 'retention-third-party',
        heading: '5. Data Storage, 7-Day Retention & Third-Party Services',
        paragraphs: [
          'We retain data only for as long as needed to deliver the learning features:',
        ],
        bullets: [
          'Authentication & Database Infrastructure: Google Firebase (Firebase Authentication, Cloud Firestore, Firebase Realtime Database).',
          '7-Day Retention Cap: Detailed activity session records (activitySessions) and sync error logs (syncErrors) expire and are purged after 7 days.',
          'Optional Online Lookup & AI Features: When you actively request an online dictionary lookup, translation, or AI explanation, only that specific request text is transmitted to the corresponding provider (such as Google Gemini, Groq, OpenRouter, Free Dictionary API, Tra Cau, or MyMemory) to return your result.',
        ],
      },
      {
        id: 'user-rights',
        heading: '6. Your Rights: Export, Sign Out, and Account Deletion',
        paragraphs: [
          'You have direct self-service control over your data in LookEng Settings:',
        ],
        bullets: [
          'Export / Import JSON: Download a complete JSON backup of your personal learning data at any time.',
          'Sign Out Without Data Loss: Signing out stops cloud sync while preserving your local study progress on your device.',
          'Permanent Account Deletion: Inside Settings -> Account & Cloud Sync -> Delete Account, after recent Google re-authentication, you can permanently delete your cloud profile, synced subcollections, and authentication record (with the choice to keep or also wipe local device data).',
        ],
      },
      {
        id: 'contact',
        heading: '7. Contact Us',
        paragraphs: [
          `For privacy questions or data deletion support, please email ${LEGAL_METADATA.contactEmail} or submit a message via the Feedback page inside LookEng.`,
          'We may update this Privacy Policy as the app evolves, and the latest effective date will always be displayed at the top of this page.',
        ],
      },
    ],
  },
};

export const TERMS_OF_SERVICE_CONTENT: Record<LegalLanguage, LegalDocument> = {
  vi: {
    title: 'Điều khoản sử dụng',
    subtitle: 'Các quy tắc và điều kiện khi sử dụng ứng dụng học tiếng Anh LookEng Up.',
    effectiveDate: LEGAL_METADATA.effectiveDateVi,
    lastUpdated: LEGAL_METADATA.effectiveDateVi,
    appName: LEGAL_METADATA.appName,
    contactEmail: LEGAL_METADATA.contactEmail,
    summaryPoints: [
      'LookEng hỗ trợ học tiếng Anh, tra từ điển offline/online và đồng bộ tiến độ cá nhân.',
      'Dữ liệu học tập bạn tự tạo thuộc quyền kiểm soát của bạn.',
      'Không được lạm dụng API, dò quét dữ liệu tự động hoặc can thiệp trái phép vào hệ thống.',
      'Các bộ từ điển mở tuân thủ ghi công theo giấy phép CC BY 4.0 / CC BY-SA 4.0.',
    ],
    sections: [
      {
        id: 'acceptance',
        heading: '1. Chấp nhận điều khoản',
        paragraphs: [
          'Bằng việc truy cập, cài đặt PWA hoặc sử dụng ứng dụng LookEng / LookEng Up ("LookEng"), bạn xác nhận đã đọc, hiểu và đồng ý bị ràng buộc bởi Điều khoản sử dụng này cùng Chính sách bảo mật của LookEng. Nếu bạn không đồng ý với bất kỳ nội dung nào, vui lòng ngừng sử dụng dịch vụ.',
        ],
      },
      {
        id: 'service-scope',
        heading: '2. Mô tả dịch vụ',
        paragraphs: [
          'LookEng cung cấp công cụ tra cứu từ điển Anh–Anh, Anh–Việt, gói từ điển ngoại tuyến (offline packs), chủ điểm ngữ pháp, luyện phát âm Shadowing, thẻ ôn tập SM-2, truyện song ngữ, danh ngôn, dịch văn bản và trợ lý AI hỗ trợ học tiếng Anh.',
          'Bạn có thể sử dụng ứng dụng miễn phí ở Chế độ Khách trên trình duyệt hoặc đăng nhập bằng tài khoản Google để sao lưu và đồng bộ tiến độ giữa các thiết bị.',
        ],
      },
      {
        id: 'acceptable-use',
        heading: '3. Tài khoản và quy tắc sử dụng hợp lệ',
        paragraphs: [
          'Khi sử dụng LookEng và tính năng đăng nhập Google, bạn đồng ý:',
        ],
        bullets: [
          'Sử dụng tài khoản Google hợp pháp thuộc quyền quản lý của bạn.',
          'Không sử dụng bot, script tự động để thu thập ồ ạt (scraping) hoặc làm quá tải hệ thống API tra cứu, dịch thuật và AI.',
          'Không tìm cách truy cập trái phép dữ liệu của người dùng khác, vượt qua cơ chế bảo mật Firebase hoặc giả mạo quyền quản trị.',
          'LookEng có quyền tạm khóa chức năng đồng bộ đám mây đối với tài khoản vi phạm điều khoản sử dụng hoặc gây rủi ro bảo mật cho hệ thống.',
        ],
      },
      {
        id: 'ip-licenses',
        heading: '4. Quyền sở hữu trí tuệ và nguồn dữ liệu mở',
        paragraphs: [
          'Mã nguồn giao diện, thương hiệu LookEng Up và phần biên tập độc quyền của ứng dụng thuộc về đội ngũ phát triển LookEng.',
          'Kho từ vựng, ghi chú và tiến độ học tập do bạn tự tạo thuộc quyền kiểm soát của bạn; bạn có thể sao lưu JSON hoặc xóa bất kỳ lúc nào.',
          'Các bộ dữ liệu từ điển công khai tích hợp trong LookEng được sử dụng và ghi công đầy đủ theo giấy phép nguồn mở tương ứng (như CC BY 4.0 và CC BY-SA 4.0 từ Wiktionary/Kaikki, Thichhoc, KOReader EN–VI, EnglishCue, Open English WordNet 2025+, SlangLane và các nguồn tri thức mở khác được liệt kê tại mục Giới thiệu & nguồn).',
        ],
      },
      {
        id: 'ai-disclaimer',
        heading: '5. Giới hạn trách nhiệm và nội dung AI',
        paragraphs: [
          'LookEng được cung cấp theo nguyên trạng ("nguyên trạng" và "tùy theo khả dụng") nhằm hỗ trợ học tập và tham khảo cá nhân.',
          'Các giải thích, ví dụ hoặc bản dịch do AI tạo ra hoặc lấy từ API bên thứ ba có thể chưa hoàn hảo trong mọi ngữ cảnh chuyên sâu. Chúng tôi không chịu trách nhiệm đối với các thiệt hại gián tiếp phát sinh từ việc phụ thuộc tuyệt đối vào bản dịch máy hoặc sự gián đoạn tạm thời của mạng/nhà cung cấp bên thứ ba.',
        ],
      },
      {
        id: 'termination-changes',
        heading: '6. Chấm dứt sử dụng và thay đổi điều khoản',
        paragraphs: [
          'Bạn có thể ngừng sử dụng LookEng hoặc tự xóa tài khoản đám mây vĩnh viễn bất kỳ lúc nào trong phần Cài đặt.',
          'Chúng tôi có thể cập nhật Điều khoản sử dụng này để phù hợp với nâng cấp sản phẩm hoặc yêu cầu pháp lý. Phiên bản mới có hiệu lực ngay khi được đăng tải cùng ngày cập nhật trên trang này.',
        ],
      },
      {
        id: 'contact',
        heading: '7. Thông tin liên hệ',
        paragraphs: [
          `Mọi thắc mắc liên quan đến Điều khoản sử dụng xin gửi về: ${LEGAL_METADATA.contactEmail}.`,
        ],
      },
    ],
  },
  en: {
    title: 'Terms of Service',
    subtitle: 'Terms and conditions governing the use of the LookEng Up English learning application.',
    effectiveDate: LEGAL_METADATA.effectiveDateEn,
    lastUpdated: LEGAL_METADATA.effectiveDateEn,
    appName: LEGAL_METADATA.appName,
    contactEmail: LEGAL_METADATA.contactEmail,
    summaryPoints: [
      'LookEng provides English dictionary lookup, offline packs, grammar lessons, and personal study sync.',
      'You retain control over your own study lists, notes, and backups.',
      'Automated scraping, API abuse, or unauthorized access attempts are strictly prohibited.',
      'Open dictionary datasets are attributed under their respective CC BY 4.0 / CC BY-SA 4.0 licenses.',
    ],
    sections: [
      {
        id: 'acceptance',
        heading: '1. Acceptance of Terms',
        paragraphs: [
          'By accessing, installing the PWA, or using LookEng / LookEng Up ("LookEng"), you agree to be bound by these Terms of Service and our Privacy Policy. If you do not agree to these terms, please discontinue use of the application.',
        ],
      },
      {
        id: 'service-scope',
        heading: '2. Description of the Service',
        paragraphs: [
          'LookEng is an offline-first English learning platform offering English–English and English–Vietnamese dictionaries, downloadable offline packs, grammar guides, shadowing audio, SM-2 spaced-repetition flashcards, bilingual stories, quotes, translation tools, and optional AI tutoring.',
          'You may use LookEng locally in Guest Mode or sign in with a Google account to synchronize your personal progress across devices.',
        ],
      },
      {
        id: 'acceptable-use',
        heading: '3. Accounts and Acceptable Use',
        paragraphs: [
          'When using LookEng and optional Google Sign-In, you agree not to:',
        ],
        bullets: [
          'Use automated bots or scrapers to harvest dictionary APIs, translations, or AI endpoints.',
          'Attempt unauthorized access to other users’ accounts, bypass Firebase security rules, or impersonate administrative roles.',
          'Use the service in any unlawful manner or disrupt platform availability.',
          'We reserve the right to lock cloud-sync access for accounts that violate these terms or threaten service security.',
        ],
      },
      {
        id: 'ip-licenses',
        heading: '4. Intellectual Property and Open Data Attribution',
        paragraphs: [
          'LookEng’s application interface, branding, and original curated educational assets remain the property of the LookEng maintainers.',
          'Your personal study records remain yours to export or delete at any time.',
          'Public offline dictionary datasets included in LookEng are redistributed with attribution under their respective open licenses (such as CC BY 4.0 and CC BY-SA 4.0 from Wiktionary/Kaikki, Thichhoc, KOReader EN–VI, EnglishCue, Open English WordNet 2025+, SlangLane, and other verified open sources listed in the About page).',
        ],
      },
      {
        id: 'ai-disclaimer',
        heading: '5. Disclaimers and AI-Generated Content',
        paragraphs: [
          'LookEng is provided on an "AS IS" and "AS AVAILABLE" basis for personal educational and reference purposes.',
          'Dictionary entries, machine translations, and optional AI explanations may contain inaccuracies in specialized contexts. LookEng is not liable for indirect or consequential damages arising from reliance on automated translations or temporary third-party outages.',
        ],
      },
      {
        id: 'termination-changes',
        heading: '6. Termination and Updates',
        paragraphs: [
          'You may stop using LookEng or permanently delete your cloud account at any time from Settings -> Account & Cloud Sync.',
          'We may revise these Terms of Service as features evolve. Updated terms take effect upon posting with a revised effective date.',
        ],
      },
      {
        id: 'contact',
        heading: '7. Contact',
        paragraphs: [
          `If you have questions regarding these Terms of Service, please contact ${LEGAL_METADATA.contactEmail}.`,
        ],
      },
    ],
  },
};
