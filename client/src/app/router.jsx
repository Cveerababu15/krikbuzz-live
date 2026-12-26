import { createBrowserRouter } from 'react-router';
import { AppShell } from '../layouts/AppShell.jsx';
import { RouteError } from './RouteError.jsx';
import { NotFoundPage } from './NotFoundPage.jsx';
import { DashboardPage } from '../features/matches/DashboardPage.jsx';
import { AskTab, ChatTab, InfoTab, LeaderboardTab, LiveTab, MatchCentrePage, PredictTab, ScorecardTab } from '../features/match-centre/MatchCentrePage.jsx';
import { LoginPage } from '../features/auth/LoginPage.jsx';
import { SignupPage } from '../features/auth/SignupPage.jsx';
import { GuestOnly, RequireAuth, RequireRole } from '../features/auth/RouteGuards.jsx';
import { LogoutRoute } from '../features/auth/LogoutRoute.jsx';
import { AccountPage } from '../features/account/AccountPage.jsx';
import { AdminPage } from '../features/admin/AdminPage.jsx';

export const routes = [
  {
    path: '/',
    element: <AppShell />,
    errorElement: <RouteError />,
    children: [
      { index: true, element: <DashboardPage /> },
      {
        path: 'matches/:matchId',
        element: <MatchCentrePage />,
        children: [
          { index: true, element: <LiveTab /> },
          { path: 'predict', element: <PredictTab /> },
          { path: 'leaderboard', element: <LeaderboardTab /> },
          { path: 'scorecard', element: <ScorecardTab /> },
          { path: 'chat', element: <ChatTab /> },
          { path: 'ask', element: <AskTab /> },
          { path: 'info', element: <InfoTab /> },
        ],
      },
      {
        element: <GuestOnly />,
        children: [
          { path: 'login', element: <LoginPage /> },
          { path: 'signup', element: <SignupPage /> },
        ],
      },
      {
        element: <RequireAuth />,
        children: [
          { path: 'account', element: <AccountPage /> },
          {
            element: <RequireRole role="admin" />,
            children: [{ path: 'admin', element: <AdminPage /> }],
          },
        ],
      },
      { path: 'logout', element: <LogoutRoute /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
];

export function createAppRouter() {
  return createBrowserRouter(routes);
}
