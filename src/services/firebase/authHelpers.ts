export type AuthProviderKind = 'google' | 'password' | 'anonymous' | 'other';

export function detectAuthProvider(
  isAnonymous: boolean,
  providerIds: Array<string | undefined | null>
): AuthProviderKind {
  if (isAnonymous) return 'anonymous';
  if (providerIds.includes('google.com')) return 'google';
  if (providerIds.includes('password')) return 'password';
  return 'other';
}

export function validateEmailAddress(email: string): string | null {
  const trimmed = email.trim();
  if (!trimmed) {
    return 'Vui lòng nhập địa chỉ email.';
  }
  if (trimmed.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
    return 'Địa chỉ email chưa đúng định dạng.';
  }
  return null;
}

export function validatePasswordInput(password: string, isSignUp: boolean): string | null {
  if (!password) {
    return 'Vui lòng nhập mật khẩu.';
  }
  if (isSignUp && password.length < 6) {
    return 'Mật khẩu đăng ký cần tối thiểu 6 ký tự.';
  }
  return null;
}

export function mapFirebaseAuthErrorMessage(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  switch (code) {
    case 'auth/popup-closed-by-user':
      return 'Bạn đã đóng cửa sổ đăng nhập Google trước khi hoàn tất.';
    case 'auth/popup-blocked':
      return 'Trình duyệt đang chặn cửa sổ bật lên. Vui lòng cho phép popup để đăng nhập Google.';
    case 'auth/cancelled-popup-request':
      return 'Yêu cầu đăng nhập trước đó đã bị hủy. Vui lòng thử lại.';
    case 'auth/network-request-failed':
      return 'Không có kết nối mạng. Bạn vẫn có thể tiếp tục học ngoại tuyến với dữ liệu trên máy.';
    case 'auth/requires-recent-login':
      return 'Phiên đăng nhập đã cũ. Vui lòng xác thực lại tài khoản để tiếp tục.';
    case 'auth/unauthorized-domain':
      return 'Tên miền hiện tại chưa được cấp phép trong Firebase Authentication (Authorized domains).';
    case 'auth/invalid-email':
      return 'Địa chỉ email không hợp lệ.';
    case 'auth/user-disabled':
      return 'Tài khoản này đã bị vô hiệu hóa.';
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'Email hoặc mật khẩu chưa chính xác.';
    case 'auth/email-already-in-use':
      return 'Email này đã được đăng ký. Vui lòng chuyển sang tab Đăng nhập hoặc dùng Quên mật khẩu.';
    case 'auth/weak-password':
      return 'Mật khẩu quá yếu. Vui lòng dùng tối thiểu 6 ký tự.';
    case 'auth/too-many-requests':
      return 'Bạn đã thao tác quá nhiều lần. Vui lòng đợi ít phút rồi thử lại.';
    case 'auth/operation-not-allowed':
      return 'Phương thức đăng nhập này chưa được bật trong Firebase Authentication Console.';
    case 'auth/credential-already-in-use':
      return 'Tài khoản Google hoặc Email này đã tồn tại trên hệ thống. Hãy đăng xuất phiên ẩn danh rồi đăng nhập trực tiếp (dữ liệu trên máy vẫn được giữ nguyên).';
    default:
      return err instanceof Error ? err.message : 'Đăng nhập thất bại. Vui lòng thử lại.';
  }
}
