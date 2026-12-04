import { useEffect } from 'react';
import { HashRouter, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { AppShell } from '@/components/layout/AppShell';
import { background } from '@/lib/api';
import { Dashboard } from '@/screens/Dashboard';
import { SessionsExplorer } from '@/screens/SessionsExplorer';
import { SessionDetails } from '@/screens/SessionDetails';
import { Projects } from '@/screens/Projects';
import { AiAgents } from '@/screens/AiAgents';
import { FileActivity } from '@/screens/FileActivity';
import { Settings } from '@/screens/Settings';
import { Search } from '@/screens/Search';

function NavigationBridge() {
  const navigate = useNavigate();
  useEffect(() => background.onNavigate((route) => navigate(route)), [navigate]);
  return null;
}

export function App() {
  return (
    <HashRouter>
      <NavigationBridge />
      <Routes>
        <Route element={<AppShell />}>
          <Route index element={<Dashboard />} />
          <Route path="sessions" element={<SessionsExplorer />} />
          <Route path="sessions/:sessionId" element={<SessionDetails />} />
          <Route path="projects" element={<Projects />} />
          <Route path="agents" element={<AiAgents />} />
          <Route path="file-activity" element={<FileActivity />} />
          <Route path="search" element={<Search />} />
          <Route path="settings" element={<Settings />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </HashRouter>
  );
}
