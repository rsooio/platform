import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { AdminProvider } from 'platform/admin/AdminContext.tsx';
import { AdminShell } from 'platform/admin/AdminShell.tsx';
import { NotFoundPage } from 'platform/admin/pages.tsx';

export default function bootstrap(frontend: any) {
  const routes = frontend.pages.map((page: any) => {
    const Page = frontend.loadPage(page);
    return <Route key={page.route} path={page.route} element={<Page />} />;
  });
  const root = document.getElementById('root');
  if (!root) throw new Error('找不到 #root');
  createRoot(root).render(
    <AdminProvider>
      <BrowserRouter basename={frontend.basename}>
        <Routes>
          <Route element={<AdminShell />}>
            {routes}
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </AdminProvider>,
  );
}
