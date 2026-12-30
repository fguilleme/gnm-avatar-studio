// An inexpensive longitudinal/azimuthal approximation, not a path tracer.
// The two internal paths traverse the same pigment once (TT) and twice (TRT).
// Angular spread and cuticle offset are correlated within each sub-lock.
export const lobesE = `
vec3 eyeE=normalize(vViewPosition), T_E=vFiber/max(.0001,length(vFiber));
vec3 bodyE=reflectedLight.directDiffuse+reflectedLight.indirectDiffuse;
vec3 sigmaE=clamp(sqrt(max(diffuseColor.rgb,vec3(0.))),0.,1.);
vec3 glintE=vec3(0.);
float rE=clamp(roughnessFactor+.14*(profileE.y-.5),.05,1.);
float aE=clamp(fiberGlow/max(.0001,specularIntensity),0.,1.);
float shiftE=.061+.075*(profileE.y-.5);
float sharpE=mix(210.,25.,rE*rE)*(.6+.65*aE);
float viewT=dot(T_E,eyeE);
vec3 eyeN=eyeE-viewT*T_E;
#if NUM_DIR_LIGHTS > 0
for(int i=0;i<NUM_DIR_LIGHTS;i++){
 vec3 L=directionalLights[i].direction;
 float lightT=dot(T_E,L);
 vec3 lightN=L-lightT*T_E;
 float az=clamp(dot(eyeN,lightN)*inversesqrt(max(.00001,dot(eyeN,eyeN)*dot(lightN,lightN))),-1.,1.);
 float front=.5+.5*az;
 float h=.5*(viewT+lightT);
 float R=exp(-sharpE*(h-shiftE)*(h-shiftE))*(.16+.84*front);
 float TT=exp(-.55*sharpE*h*h)*(1.-front)*(1.-front);
 float TRT=exp(-.38*sharpE*(h+1.6*shiftE)*(h+1.6*shiftE))*front;
 vec3 energy=.068*R*(.31+.69*sigmaE)+.16*TT*sigmaE+.095*TRT*sigmaE*sigmaE;
 glintE+=directionalLights[i].color*energy*sqrt(max(0.,1.-lightT*lightT));
}
#endif
outgoingLight=bodyE*(.69+.38*grain)*(.89+.11*depth)+min(vec3(.21),glintE*specularIntensity*(.38+.96*aE)*(.22+.78*depth));
`;
