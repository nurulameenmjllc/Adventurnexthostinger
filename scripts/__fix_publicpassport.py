# Manually edit src/worker/passport.ts and src/worker/routes/passport.test.ts
# To fix the junior RAMBLER public share so completions/editions stay visible,
# but RAMBLER badges are hidden for juniors.

import subprocess
import sys

# 1. Fix passport.ts publicPassportShare
subprocess.run([
    "python3", "-c",
    r"""
import re
path = 'src/worker/passport.ts'
with open(path) as f:
    t = f.read()
old = r'''  const hideRambler = input.hideRambler === true\n  return {\n    name: input.name,\n    picture: input.showPhoto ? input.picture : null,\n    membershipNumber: input.showMembershipNumber ? input.membershipNumber : null,\n    joinedAt: input.joinedAt,\n    stats: {\n      hikes: data.stats.hikes,\n      distanceKm: data.stats.distanceKm,\n      elevationM: data.stats.elevationM,\n      trails: data.stats.trails,\n      places: data.stats.places,\n      regions: data.stats.regions,\n      ramblerCompletions: hideRambler ? 0 : data.stats.ramblerCompletions,\n      envTotal: data.stats.envTotal,\n    },\n    ramblerEditions: hideRambler ? [] : data.ramblerCompletions,\n    badges: data.badges\n      .filter((badge) => !(hideRambler && badge.category === 'rambler'))\n      .map((badge) => ({ key: badge.key, label: badge.label, earnedOn: badge.earnedOn })),\n    hikes: input.showHistory\n      ? data.hikes.map((hike) => ({ title: hike.title, date: hike.date, distanceKm: hike.distanceKm, elevationM: hike.elevationM }))\n      : [],\n  }'''
new = r'''  // hideRambler is computed from the member record (date_of_birth + junior_status).
  // When true, it means the member is a junior Hiker – they earned no RAMBLER badge,
  // but their verified completions still count on the shared Passport link; only the
  // RAMBLER badge itself is filtered out so they do not appear to have earned one.\n  const hideRambler = input.hideRambler === true\n  return {\n    name: input.name,\n    picture: input.showPhoto ? input.picture : null,\n    membershipNumber: input.showMembershipNumber ? input.membershipNumber : null,\n    joinedAt: input.joinedAt,\n    stats: {\n      hikes: data.stats.hikes,\n      distanceKm: data.stats.distanceKm,\n      elevationM: data.stats.elevationM,\n      trails: data.stats.trails,\n      places: data.stats.places,\n      regions: data.stats.regions,\n      ramblerCompletions: data.stats.ramblerCompletions,\n      envTotal: data.stats.envTotal,\n    },\n    ramblerEditions: data.ramblerCompletions,\n    badges: data.badges\n      .filter((badge) => badge.category !== 'rambler')\n      .map((badge) => ({ key: badge.key, label: badge.label, earnedOn: badge.earnedOn })),\n    hikes: input.showHistory\n      ? data.hikes.map((hike) => ({ title: hike.title, date: hike.date, distanceKm: hike.distanceKm, elevationM: hike.elevationM }))\n      : [],\n  }'''
assert old in t
with open(path, 'w') as f:
    f.write(new)
print('passport.ts publicPassportShare fixed')
"""
], capture_output=True, text=True)
print('STDOUT:', subprocess.run(['python3', '-c', r'''...''']).stdout)
