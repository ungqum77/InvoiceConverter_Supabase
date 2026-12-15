
import React, { ErrorInfo, ReactNode, useEffect } from 'react';
import { HashRouter, Routes, Route, Navigate } from 'react-router-dom';
import { Navbar } from './components/Navbar';
import { Footer } from './components/Footer';
import { Home } from './pages/Home';
import { ProductManagement } from './pages/ProductManagement';
import { InvoiceConverter } from './pages/InvoiceConverter';
import { SalesCRM } from './pages/SalesCRM';
import { PriceTable } from './pages/PriceTable';
import { SalesReport } from './pages/SalesReport';
import { Auth } from './pages/Auth';
import { AdminDashboard } from './pages/AdminDashboard';
import { InvoiceMatcher } from './pages/InvoiceMatcher';
import { Shipments } from './pages/Shipments';
import { BlogList } from './pages/BlogList';
import { BlogPostPage } from './pages/BlogPost';
import { UserGuideList } from './pages/UserGuideList';
import { UserGuidePage } from './pages/UserGuidePage';
import { Privacy } from './pages/Privacy';
import { Terms } from './pages/Terms';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Button } from './components/Button';
import { trackEvent } from './services/dbService';

// --- ErrorBoundary Component ---
interface ErrorBoundaryProps { 
  children?: ReactNode; 
}

interface ErrorBoundaryState { 
  hasError: boolean; 
  error: Error | null; 
}

class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState = { hasError: false, error: null };
  public props: Readonly<ErrorBoundaryProps>;

  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.props = props;
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("Uncaught error:", error, errorInfo);
  }

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-white p-8 rounded-2xl shadow-2xl border border-red-100 text-center">
            <div className="w-16 h-16 bg-red-100 rounded-full flex items-center justify-center mx-auto mb-4 text-red-600">
              <AlertTriangle size={32} />
            </div>
            <h1 className="text-xl font-bold text-slate-900 mb-2">앱 실행 중 오류가 발생했습니다</h1>
            <p className="text-sm text-slate-500 mb-6 leading-relaxed">
              일시적인 통신 오류이거나 설정 문제입니다.<br/>
              아래 버튼을 눌러 앱을 초기화해 보세요.
            </p>
            <div className="bg-slate-50 p-3 rounded-lg mb-6 text-left overflow-auto max-h-32">
               <p className="text-[10px] font-mono text-red-500">{this.state.error?.stack || this.state.error?.message}</p>
            </div>
            <div className="flex flex-col gap-2">
              <Button className="w-full" onClick={() => window.location.href = '/'} icon={<RefreshCw size={16}/>}>
                새로고침 및 홈으로
              </Button>
              <Button variant="secondary" className="w-full" onClick={() => { localStorage.clear(); window.location.reload(); }}>
                데이터 초기화 후 재시작
              </Button>
            </div>
          </div>
        </div>
      );
    }
    
    return this.props.children;
  }
}

// 방문자 추적용 Wrapper
const AnalyticsTracker: React.FC<{children: React.ReactNode}> = ({children}) => {
    const { isAdmin, loading: authLoading } = useAuth();

    useEffect(() => {
        // 인증 로딩 중이면 대기
        if (authLoading) return;

        const visitLogged = sessionStorage.getItem('visit_logged');
        if (!visitLogged) {
            // 관리자면 세션 표시만 하고 기록은 하지 않음
            if (isAdmin) {
                console.log("Admin visit detected - skipping analytics.");
                sessionStorage.setItem('visit_logged', 'true');
                return;
            }

            const isNewVisitor = !localStorage.getItem('visited_before');
            
            // 유입 경로 분석 (Referrer & UTM)
            const referrer = document.referrer;
            const urlParams = new URLSearchParams(window.location.search);
            const utmSource = urlParams.get('utm_source');
            const utmMedium = urlParams.get('utm_medium');
            const utmCampaign = urlParams.get('utm_campaign');

            trackEvent('visit', { 
                is_new_visitor: isNewVisitor, 
                referrer: referrer,
                source: utmSource,
                medium: utmMedium,
                campaign: utmCampaign,
                path: window.location.pathname
            });
            
            sessionStorage.setItem('visit_logged', 'true');
            if (isNewVisitor) {
                localStorage.setItem('visited_before', 'true');
            }
        }
    }, [authLoading, isAdmin]);

    return <>{children}</>;
};

/**
 * 혼자 쓰는 사이트: 업무 화면은 관리자 계정만 연다.
 * 실제 차단은 DB 접근 규칙(RLS)이 하고, 여기서는 다른 계정에 빈 화면 대신 안내를 보여 준다.
 */
const AdminOnly: React.FC<{ children: ReactNode }> = ({ children }) => {
    const { user, isAdmin, loading, signOut } = useAuth();
    if (loading) return null;
    if (!user) return <Navigate to="/auth" replace />;
    if (!isAdmin) return (
        <div className="flex flex-col items-center justify-center min-h-[60vh] text-center p-4">
            <AlertTriangle size={48} className="text-red-500 mb-4" />
            <h2 className="text-2xl font-bold text-slate-900">관리자 전용입니다</h2>
            <p className="text-slate-500 mb-6">{user.email} 계정은 사용할 수 없습니다.</p>
            <button onClick={signOut} className="px-5 py-2.5 bg-primary text-white rounded-xl text-sm font-bold">로그아웃</button>
        </div>
    );
    return <>{children}</>;
};

const App: React.FC = () => {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <AnalyticsTracker>
            <HashRouter>
            <div className="min-h-screen bg-background-light flex flex-col">
                <Navbar />
                <div className="flex-1">
                    <Routes>
                    <Route path="/" element={<Home />} />
                    <Route path="/auth" element={<Auth />} />
                    <Route path="/products" element={<AdminOnly><ProductManagement /></AdminOnly>} />
                    <Route path="/convert" element={<AdminOnly><InvoiceConverter /></AdminOnly>} />
                    <Route path="/crm" element={<AdminOnly><SalesCRM /></AdminOnly>} />
                    <Route path="/prices" element={<AdminOnly><PriceTable /></AdminOnly>} />
                    <Route path="/report" element={<AdminOnly><SalesReport /></AdminOnly>} />
                    <Route path="/shipments" element={<AdminOnly><Shipments /></AdminOnly>} />
                    <Route path="/admin" element={<AdminDashboard />} />
                    <Route path="/admin/match" element={<InvoiceMatcher />} />
                    <Route path="/blog" element={<BlogList />} />
                    <Route path="/blog/:slug" element={<BlogPostPage />} />
                    <Route path="/guides" element={<UserGuideList />} />
                    <Route path="/guides/:slug" element={<UserGuidePage />} />
                    <Route path="/privacy" element={<Privacy />} />
                    <Route path="/terms" element={<Terms />} />
                    </Routes>
                </div>
                <Footer />
            </div>
            </HashRouter>
        </AnalyticsTracker>
      </AuthProvider>
    </ErrorBoundary>
  );
};

export default App;
